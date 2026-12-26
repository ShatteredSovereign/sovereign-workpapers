import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  WorkpapersError,
  assembleFinancialStatements,
  assembleLeadSheets,
  buildPjeSummary,
  createEngagement,
  initStore,
  mapAccountToLeadSheet,
  rolloverEngagement,
  type SeatAclContext,
} from '../src/index.ts';
import {
  closeProfitAndLossIntoRetainedEarnings,
  isProfitAndLossAccount,
  selectRolloverTrialBalance,
} from '../src/domain/engagement-close.ts';

/** Spec E golden TB in integer cents; range NI is $136,530. */
const SPEC_E_GOLDEN_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 30_000_000 },
  { accountCode: '1100', accountName: 'AR', balanceCents: 18_400_000 },
  { accountCode: '1300', accountName: 'Inventory', balanceCents: 12_250_000 },
  { accountCode: '1410', accountName: 'Prepaid Insurance', balanceCents: 1_850_000 },
  { accountCode: '1600', accountName: 'Equipment', balanceCents: 42_000_000 },
  { accountCode: '1750', accountName: 'Accumulated Depreciation', balanceCents: -8_400_000 },
  { accountCode: '1900', accountName: 'Deposits', balanceCents: 2_000_000 },
  { accountCode: '2000', accountName: 'AP', balanceCents: -9_800_000 },
  { accountCode: '2100', accountName: 'Accrued Liabilities', balanceCents: -3_200_000 },
  { accountCode: '2500', accountName: 'Term Loan', balanceCents: -20_000_000 },
  { accountCode: '3000', accountName: 'Common Stock', balanceCents: -10_000_000 },
  { accountCode: '3900', accountName: 'Retained Earnings', balanceCents: -41_447_000 },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -62_400_000 },
  { accountCode: '5000', accountName: 'COGS', balanceCents: 25_263_500 },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 16_412_000 },
  { accountCode: '7000', accountName: 'Depreciation', balanceCents: 2_100_000 },
  { accountCode: '8100', accountName: 'Interest Expense', balanceCents: 1_250_000 },
  { accountCode: '9100', accountName: 'Tax Expense', balanceCents: 3_721_500 },
];

/** Spec E 10–40 mappings that previously collided with the 10–70 binder index. */
const SPEC_E_LEGACY_MAPPINGS = [
  { accountCode: '1010', leadSheetCode: '10' },
  { accountCode: '1100', leadSheetCode: '15' },
  { accountCode: '1300', leadSheetCode: '20' },
  { accountCode: '1410', leadSheetCode: '20' },
  { accountCode: '1600', leadSheetCode: '40' },
  { accountCode: '1750', leadSheetCode: '40' },
  { accountCode: '1900', leadSheetCode: '20' },
  { accountCode: '2000', leadSheetCode: '30' },
  { accountCode: '2100', leadSheetCode: '30' },
  { accountCode: '2500', leadSheetCode: '40' },
  { accountCode: '3000', leadSheetCode: '40' },
  { accountCode: '3900', leadSheetCode: '40' },
  { accountCode: '4000', leadSheetCode: '40' },
  { accountCode: '5000', leadSheetCode: '40' },
  { accountCode: '6100', leadSheetCode: '40' },
  { accountCode: '7000', leadSheetCode: '40' },
  { accountCode: '8100', leadSheetCode: '40' },
  { accountCode: '9100', leadSheetCode: '40' },
];

const ADJUSTED_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 16_155_000 },
  { accountCode: '3900', accountName: 'Retained Earnings', balanceCents: -14_280_000 },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000 },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000 },
];

const FINAL_FS_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 15_655_000 },
  { accountCode: '1410', accountName: 'Prepaid Insurance', balanceCents: 500_000 },
  { accountCode: '3900', accountName: 'Retained Earnings', balanceCents: -14_280_000 },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000 },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000 },
];

describe('Wave 4 CPA audit goldens', () => {
  it('classifies Spec E 10-40 equity/revenue/expense maps and matches NI $136,530', () => {
    assert.equal(mapAccountToLeadSheet('3000', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'DD');
    assert.equal(mapAccountToLeadSheet('4000', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'EE');
    assert.equal(mapAccountToLeadSheet('6100', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'FF');
    assert.equal(mapAccountToLeadSheet('9100', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'GG');
    assert.equal(mapAccountToLeadSheet('2000', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'AA');
    assert.equal(mapAccountToLeadSheet('1600', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'E');
    assert.equal(mapAccountToLeadSheet('1410', SPEC_E_LEGACY_MAPPINGS)?.alpha, 'D');
    const fs = assembleFinancialStatements(SPEC_E_GOLDEN_TB, SPEC_E_LEGACY_MAPPINGS);
    assert.equal(fs.equityCents, 51_447_000);
    assert.notEqual(fs.equityCents, 0);
    assert.equal(fs.revenueCents, 62_400_000);
    assert.equal(fs.expenseCents, 43_775_500);
    assert.equal(fs.otherIncomeExpenseCents, 4_971_500);
    assert.equal(fs.netIncomeCents, 13_653_000);
    assert.equal(fs.assetsCents, 98_100_000);
    assert.equal(fs.liabilitiesCents, 33_000_000);
  });

  it('fails closed on unmapped 1999 and duplicate TB or mapping rows', () => {
    assert.equal(mapAccountToLeadSheet('1999')?.alpha, undefined);
    const unmapped = [
      ...SPEC_E_GOLDEN_TB,
      { accountCode: '1999', accountName: 'Suspense', balanceCents: 100 },
      { accountCode: '3900b', accountName: 'Plug', balanceCents: -100 },
    ];
    assert.throws(
      () => assembleLeadSheets(unmapped),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'UNMAPPED_ACCOUNTS',
    );
    const dupTb = [
      { accountCode: '1010', accountName: 'Cash', balanceCents: 100 },
      { accountCode: '1010', accountName: 'Cash duplicate', balanceCents: 50 },
      { accountCode: '3000', accountName: 'Equity', balanceCents: -150 },
    ];
    assert.throws(
      () => assembleLeadSheets(dupTb),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'DUPLICATE_MAPPING',
    );
    assert.throws(
      () => assembleFinancialStatements(SPEC_E_GOLDEN_TB, [
        { accountCode: '3000', leadSheetCode: '40' },
        { accountCode: '3000', leadSheetCode: 'DD' },
      ]),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'DUPLICATE_MAPPING',
    );
  });

  it('rolls forward from the Adjusted TB, closes P&L into RE, and zeros opening P&L', () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-wave4-roll-'));
    try {
      const store = initStore(dir, 'CPA');
      const seat: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store };
      createEngagement(ctx, {
        clientId: 'acme',
        year: 2026,
        periodEnd: '2026-12-31',
        clientMetadata: { displayName: 'Acme LLC' },
        trialBalance: FINAL_FS_TB,
        adjustedTrialBalance: ADJUSTED_TB,
        leadSheetMappings: { '3900': '40', '4000': '40', '6100': '40' },
      });
      const rolled = rolloverEngagement(ctx, 'acme', 2026, 2027);
      const opening = new Map(rolled.next.openingBalances.map((row) => [row.accountCode, row.balanceCents]));
      const comparative = new Map(rolled.next.priorYearComparativeBalances.map((row) => [row.accountCode, row]));
      assert.equal(opening.get('1010'), 16_155_000);
      assert.equal(opening.get('1410'), undefined);
      assert.equal(opening.get('3900'), -16_155_000);
      assert.equal(opening.get('4000'), 0);
      assert.equal(opening.get('6100'), 0);
      assert.equal(comparative.get('1010')?.balanceCents, 16_155_000);
      assert.equal(comparative.get('4000')?.balanceCents, -8_000_000);
      assert.equal(comparative.get('3900')?.balanceCents, -14_280_000);
      assert.equal(rolled.next.trialBalance.find((row) => row.accountCode === '3900')?.balanceCents, -16_155_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('excludes clearly trivial SUD items so Iron Curtain and Rollover match -$1,850 / -$4,250', () => {
    const sud = buildPjeSummary([
      { mappingId: 'posted', amountCents: -185_000, priorYearCents: 240_000 },
      { mappingId: 'trivial', amountCents: -42_000, priorYearCents: 0 },
    ], 500_000, 50_000);
    assert.equal(sud.trivialItems.length, 1);
    assert.equal(sud.trivialItems[0]?.mappingId, 'trivial');
    assert.equal(sud.items.find((row) => row.mappingId === 'trivial')?.clearlyTrivial, true);
    assert.equal(sud.ironCurtainCents, -185_000);
    assert.equal(sud.rolloverCents, -425_000);
    const included = buildPjeSummary([
      { mappingId: 'posted', amountCents: -185_000, priorYearCents: 240_000 },
      { mappingId: 'trivial', amountCents: -42_000, priorYearCents: 0 },
    ], 500_000);
    assert.equal(included.ironCurtainCents, -227_000);
    assert.equal(included.rolloverCents, -467_000);
  });

  it('covers close fallbacks: 3900 RE code, missing RE, unmapped P&L digits, and TB source selection', () => {
    assert.equal(mapAccountToLeadSheet('CASHX', { CASHX: '40' })?.alpha, 'AA');
    assert.equal(isProfitAndLossAccount({ accountCode: '1999', accountName: 'Suspense', balanceCents: 0 }), false);
    assert.equal(isProfitAndLossAccount({ accountCode: 'REV', accountName: 'Revenue', balanceCents: 0 }), false);
    assert.equal(isProfitAndLossAccount({ accountCode: '40001', accountName: 'Sales', balanceCents: -100 }), true);
    const closed = closeProfitAndLossIntoRetainedEarnings([
      { accountCode: '1010', accountName: 'Cash', balanceCents: 1_875_000 },
      { accountCode: '3900', accountName: 'Equity Close', balanceCents: 0 },
      { accountCode: '4000', accountName: 'Revenue', balanceCents: -1_875_000 },
    ]);
    assert.equal(closed.find((row) => row.accountCode === '3900')?.balanceCents, -1_875_000);
    assert.equal(closed.find((row) => row.accountCode === '4000')?.balanceCents, 0);
    assert.throws(
      () => closeProfitAndLossIntoRetainedEarnings([
        { accountCode: '1010', accountName: 'Cash', balanceCents: 100 },
        { accountCode: '4000', accountName: 'Revenue', balanceCents: -100 },
      ]),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
    );
    const tb = [{ accountCode: '1010', accountName: 'Cash', balanceCents: 1 }];
    assert.equal(selectRolloverTrialBalance(tb), tb);
    assert.equal(selectRolloverTrialBalance(tb, []), tb);
    assert.equal(selectRolloverTrialBalance(tb, ADJUSTED_TB), ADJUSTED_TB);
  });
});
