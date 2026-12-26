import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  loadEngagement,
  mapAccountToLeadSheet,
  normalizeLeadSheetMappings,
  rolloverEngagement,
  type LeadSheetBinder,
  type SeatAclContext,
} from '../src/index.ts';
import { selectRolloverTrialBalance } from '../src/domain/engagement-close.ts';

const S1_01_TB = [
  { accountCode: '1010', accountName: 'Operating Cash', balanceCents: 14_285_045, leadSheet: 'A' },
  { accountCode: '1020', accountName: 'Payroll Cash', balanceCents: 1_842_000, leadSheet: 'A' },
  { accountCode: '1100', accountName: 'Accounts Receivable', balanceCents: 28_460_000, leadSheet: 'B' },
  { accountCode: '1105', accountName: 'Allowance for Doubtful Accounts', balanceCents: -1_423_000, leadSheet: 'B' },
  { accountCode: '1200', accountName: 'Inventory', balanceCents: 9_640_055, leadSheet: 'C' },
  { accountCode: '1300', accountName: 'Prepaid Insurance', balanceCents: 1_860_000, leadSheet: 'D' },
  { accountCode: '1310', accountName: 'Prepaid Rent', balanceCents: 640_000, leadSheet: 'D' },
  { accountCode: '1500', accountName: 'Equipment', balanceCents: 42_000_000, leadSheet: 'E' },
  { accountCode: '1510', accountName: 'Vehicles', balanceCents: 13_500_000, leadSheet: 'E' },
  { accountCode: '1590', accountName: 'Accumulated Depreciation', balanceCents: -18_650_000, leadSheet: 'E' },
  { accountCode: '2000', accountName: 'Accounts Payable', balanceCents: -11_234_080, leadSheet: 'AA' },
  { accountCode: '2100', accountName: 'Accrued Liabilities', balanceCents: -2_418_020, leadSheet: 'BB' },
  { accountCode: '2110', accountName: 'Payroll Taxes Payable', balanceCents: -312_500, leadSheet: 'BB' },
  { accountCode: '2500', accountName: 'Notes Payable', balanceCents: -25_000_000, leadSheet: 'CC' },
  { accountCode: '2510', accountName: 'Long-Term Debt', balanceCents: -4_500_000, leadSheet: 'CC' },
  { accountCode: '3000', accountName: 'Common Stock', balanceCents: -10_000_000, leadSheet: 'EE' },
  { accountCode: '3100', accountName: 'Retained Earnings', balanceCents: -29_536_500, leadSheet: 'EE' },
  { accountCode: '3200', accountName: 'Treasury Stock', balanceCents: 4_500_000, leadSheet: 'EE' },
  { accountCode: '4000', accountName: 'Sales', balanceCents: -128_000_000, leadSheet: '10' },
  { accountCode: '4010', accountName: 'Service Revenue', balanceCents: -14_500_000, leadSheet: '10' },
  { accountCode: '4090', accountName: 'Sales Returns', balanceCents: 1_250_000, leadSheet: '10' },
  { accountCode: '5000', accountName: 'COGS Materials', balanceCents: 54_000_000, leadSheet: '20' },
  { accountCode: '5100', accountName: 'COGS Labor', balanceCents: 31_840_000, leadSheet: '20' },
  { accountCode: '6000', accountName: 'Salaries', balanceCents: 22_500_000, leadSheet: '30' },
  { accountCode: '6100', accountName: 'Rent', balanceCents: 11_860_000, leadSheet: '30' },
  { accountCode: '6200', accountName: 'Utilities', balanceCents: 4_820_000, leadSheet: '30' },
  { accountCode: '7000', accountName: 'Interest Expense', balanceCents: 1_897_000, leadSheet: '40' },
  { accountCode: '7100', accountName: 'Income Tax Expense', balanceCents: 680_000, leadSheet: '40' },
];

const S1_01_MAPPINGS = Object.fromEntries(S1_01_TB.map((row) => [row.accountCode, row.leadSheet]));

const GOLDEN_NETS: Readonly<Record<string, string>> = {
  A: '$161,270.45',
  B: '$270,370.00',
  C: '$96,400.55',
  D: '$25,000.00',
  E: '$368,500.00',
  AA: '-$112,340.80',
  BB: '-$27,305.20',
  CC: '-$295,000.00',
  EE: '-$350,365.00',
  '10': '-$1,412,500.00',
  '20': '$858,400.00',
  '30': '$391,800.00',
  '40': '$25,770.00',
};

const ADJUSTED_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 15_655_000 },
  { accountCode: '1100', accountName: 'Accounts Receivable', balanceCents: 18_500_000 },
  { accountCode: '2150', accountName: 'Accrued Reclass', balanceCents: 0 },
  { accountCode: '2400', accountName: 'Current Portion of LTD', balanceCents: 0 },
  { accountCode: '2500', accountName: 'Long-Term Debt', balanceCents: -18_000_000 },
  { accountCode: '3100', accountName: 'Retained Earnings', balanceCents: -14_280_000 },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000 },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000 },
];

const FINAL_FS_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 15_655_000 },
  { accountCode: '1100', accountName: 'Accounts Receivable', balanceCents: 18_915_000 },
  { accountCode: '2150', accountName: 'Accrued Reclass', balanceCents: -415_000 },
  { accountCode: '2400', accountName: 'Current Portion of LTD', balanceCents: -3_600_000 },
  { accountCode: '2500', accountName: 'Long-Term Debt', balanceCents: -14_400_000 },
  { accountCode: '3100', accountName: 'Retained Earnings', balanceCents: -14_280_000 },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000 },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000 },
];

function tbRows(): { accountCode: string; accountName: string; balanceCents: number }[] {
  return S1_01_TB.map((row) => ({
    accountCode: row.accountCode, accountName: row.accountName, balanceCents: row.balanceCents,
  }));
}

function formatGoldenDollars(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return sign + '$' + whole + '.' + String(abs % 100).padStart(2, '0');
}

function sectionNet(binder: LeadSheetBinder, alpha: string): number {
  return binder.sections.find((section) => section.section.alpha === alpha)?.totalCents ?? Number.NaN;
}

function assertS101Nets(binder: LeadSheetBinder): void {
  for (const row of S1_01_TB) {
    assert.equal(mapAccountToLeadSheet(row.accountCode)?.alpha, row.leadSheet);
  }
  for (const [alpha, dollars] of Object.entries(GOLDEN_NETS)) {
    assert.equal(formatGoldenDollars(sectionNet(binder, alpha)), dollars);
  }
}

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'swp-wave5c-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Wave 5c Spec E CPA audit goldens', () => {
  it('S1-01 maps explicit Spec E codes and default ranges to the same golden nets', () => {
    const accounts = tbRows();
    for (const row of S1_01_TB) {
      assert.equal(mapAccountToLeadSheet(row.accountCode, S1_01_MAPPINGS)?.alpha, row.leadSheet);
    }
    const explicit = assembleLeadSheets(accounts, S1_01_MAPPINGS);
    const ranged = assembleLeadSheets(accounts);
    assertS101Nets(explicit);
    assertS101Nets(ranged);
    const fs = assembleFinancialStatements(accounts, S1_01_MAPPINGS);
    assert.equal(formatGoldenDollars(-fs.equityCents), '-$350,365.00');
    assert.equal(formatGoldenDollars(fs.netIncomeCents), '$136,530.00');
    assert.equal(mapAccountToLeadSheet('1999')?.alpha, undefined);
  });

  it('S3-03 keeps PJE-2 on SUD when only Rollover exceeds clearly trivial', () => {
    const sud = buildPjeSummary([
      { mappingId: 'PJE-1', amountCents: -185_000, priorYearCents: 0 },
      { mappingId: 'PJE-2', amountCents: 0, priorYearCents: 240_000 },
      { mappingId: 'PJE-3', amountCents: -42_000, priorYearCents: 0 },
    ], 2_500_000, 100_000);
    assert.equal(sud.items.find((row) => row.mappingId === 'PJE-2')?.ironCurtainEffectCents, 0);
    assert.equal(sud.items.find((row) => row.mappingId === 'PJE-2')?.rolloverEffectCents, -240_000);
    assert.equal(sud.items.find((row) => row.mappingId === 'PJE-2')?.clearlyTrivial, false);
    assert.equal(sud.trivialItems.length, 1);
    assert.equal(sud.trivialItems[0]?.mappingId, 'PJE-3');
    assert.equal(formatGoldenDollars(sud.ironCurtainCents), '-$1,850.00');
    assert.equal(formatGoldenDollars(sud.rolloverCents), '-$4,250.00');
    assert.equal(sud.ironCurtainMaterial, false);
    assert.equal(sud.rolloverMaterial, false);
    assert.equal(sud.evaluation, 'PASS_UNADJUSTED_DIFFERENCES_IMMATERIAL');
  });

  it('S3-01/S3-02/S3-04 keep RJEs on Final FS TB and roll Adjusted TB into 2026 openings', () => {
    withDir((dir) => {
      const store = initStore(dir, 'CPA');
      const seat: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store };
      const created = createEngagement(ctx, {
        clientId: 'acme', year: 2025, periodEnd: '2025-12-31',
        clientMetadata: { displayName: 'Acme LLC' },
        unadjustedTrialBalance: ADJUSTED_TB,
        adjustedTrialBalance: ADJUSTED_TB,
        finalFsTrialBalance: FINAL_FS_TB,
        leadSheetMappings: { '3100': 'EE', '4000': '10', '6100': '30' },
      });
      const finalFs = new Map(created.finalFsTrialBalance.map((row) => [row.accountCode, row.balanceCents]));
      assert.equal(formatGoldenDollars(finalFs.get('1100') ?? 0), '$189,150.00');
      assert.equal(formatGoldenDollars(finalFs.get('2150') ?? 0), '-$4,150.00');
      assert.equal(formatGoldenDollars(finalFs.get('2400') ?? 0), '-$36,000.00');
      assert.equal(formatGoldenDollars(finalFs.get('2500') ?? 0), '-$144,000.00');
      const rolled = rolloverEngagement(ctx, 'acme', 2025, 2026);
      const opening = new Map(rolled.next.openingBalances.map((row) => [row.accountCode, row.balanceCents]));
      assert.equal(formatGoldenDollars(opening.get('1100') ?? 0), '$185,000.00');
      assert.equal(formatGoldenDollars(opening.get('2150') ?? 0), '$0.00');
      assert.equal(formatGoldenDollars(opening.get('2400') ?? 0), '$0.00');
      assert.equal(formatGoldenDollars(opening.get('2500') ?? 0), '-$180,000.00');
      assert.equal(formatGoldenDollars(opening.get('3100') ?? 0), '-$161,550.00');
    });
  });

  it('fails closed when rollover would otherwise copy Final FS TB into openings', () => {
    withDir((dir) => {
      const store = initStore(dir, 'CPA');
      const seat: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store };
      createEngagement(ctx, {
        clientId: 'acme', year: 2025, periodEnd: '2025-12-31',
        clientMetadata: { displayName: 'Acme LLC' },
        trialBalance: ADJUSTED_TB,
      });
      const path = join(dir, 'clients', 'acme', 'engagements', '2025.json');
      const loaded = loadEngagement(ctx, 'acme', 2025);
      writeFileSync(path, JSON.stringify({
        ...loaded, trialBalance: FINAL_FS_TB, unadjustedTrialBalance: [],
        adjustedTrialBalance: [], finalFsTrialBalance: FINAL_FS_TB,
      }));
      assert.throws(
        () => rolloverEngagement(ctx, 'acme', 2025, 2026),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
      );
      assert.throws(
        () => selectRolloverTrialBalance({ trialBalance: FINAL_FS_TB, finalFsTrialBalance: FINAL_FS_TB }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
      );
    });
  });

  it('rejects null and multi-code explicit mappings with typed domain errors', () => {
    assert.throws(
      () => normalizeLeadSheetMappings({ '1999': null }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'UNMAPPED_ACCOUNTS',
    );
    assert.throws(
      () => mapAccountToLeadSheet('1999', { '1999': null }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'UNMAPPED_ACCOUNTS',
    );
    assert.throws(
      () => assembleLeadSheets(
        [{ accountCode: '1999', accountName: 'Suspense', balanceCents: 100 }, { accountCode: '3000', accountName: 'Equity', balanceCents: -100 }],
        { '1999': null },
      ),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'UNMAPPED_ACCOUNTS',
    );
    assert.throws(
      () => normalizeLeadSheetMappings({ '1100': ['B', 'D'] }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'DUPLICATE_MAPPING',
    );
    assert.throws(
      () => mapAccountToLeadSheet('1100', { '1100': ['B', 'D'] }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'DUPLICATE_MAPPING',
    );
  });
});
