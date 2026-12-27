import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  WorkpapersError,
  createEmptyStore,
  createEngagement,
  exportClientWorkpapersArchive,
  initStore,
  rolloverClientEngagementYear,
  verifyClientWorkpapersArchive,
  type BinderEngagement,
  type WorkpapersStore,
} from '../src/index.ts';
import { assertNoUnmaskedPii, maskSensitiveDeep } from '../src/domain/pii-mask.ts';
import { resolveCreateTrialBalances } from '../src/domain/engagement-build.ts';
import { selectRolloverTrialBalance } from '../src/domain/engagement-close.ts';

const ADJUSTED_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 15_655_000, clientId: 'acme' },
  { accountCode: '1100', accountName: 'Accounts Receivable', balanceCents: 18_500_000, clientId: 'acme' },
  { accountCode: '2150', accountName: 'Accrued Reclass', balanceCents: 0, clientId: 'acme' },
  { accountCode: '2400', accountName: 'Current Portion of LTD', balanceCents: 0, clientId: 'acme' },
  { accountCode: '2500', accountName: 'Long-Term Debt', balanceCents: -18_000_000, clientId: 'acme' },
  { accountCode: '3100', accountName: 'Retained Earnings', balanceCents: -14_280_000, clientId: 'acme' },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000, clientId: 'acme' },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000, clientId: 'acme' },
];

const FINAL_FS_TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 15_655_000, clientId: 'acme' },
  { accountCode: '1100', accountName: 'Accounts Receivable', balanceCents: 18_915_000, clientId: 'acme' },
  { accountCode: '2150', accountName: 'Accrued Reclass', balanceCents: -415_000, clientId: 'acme' },
  { accountCode: '2400', accountName: 'Current Portion of LTD', balanceCents: -3_600_000, clientId: 'acme' },
  { accountCode: '2500', accountName: 'Long-Term Debt', balanceCents: -14_400_000, clientId: 'acme' },
  { accountCode: '3100', accountName: 'Retained Earnings', balanceCents: -14_280_000, clientId: 'acme' },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000, clientId: 'acme' },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000, clientId: 'acme' },
];

function engagement(partial: Partial<BinderEngagement> & Pick<BinderEngagement, 'engagementId' | 'year'>): BinderEngagement {
  return {
    schemaVersion: '1.0.0',
    fileId: partial.engagementId,
    periodEnd: String(partial.year) + '-12-31',
    locked: false,
    clientMetadata: { displayName: 'Acme' },
    chartOfAccounts: [{ accountCode: '1010', accountName: 'Cash' }],
    leadSheetMappings: { '1010': 'A', '3100': 'EE', '4000': '10', '6100': '30' },
    permanentFileRefs: [],
    trialBalance: ADJUSTED_TB,
    adjustedTrialBalance: ADJUSTED_TB,
    openingBalances: [],
    priorYearComparativeBalances: [],
    ...partial,
  };
}

describe('Wave 8 CPA audit P1 regressions', () => {
  it('masks bank/TIN key variants, numeric values, arrays, and undashed or spaced TINs', () => {
    const raw = {
      routing: 21000021,
      account: '123456789012',
      acct_no: 99887766,
      account_no: '44556677',
      acctNumber: '11223344',
      bank_account_number: ['55667788'],
      aba: '021000021',
      ssn: 123456789,
      ein: '123456789',
      tin: '123 45 6789',
      nested: { EIN: '12 3456789', note: 'SSN 123456789 and Routing 021000021' },
    };
    const masked = maskSensitiveDeep(raw);
    const text = JSON.stringify(masked);
    assert.equal(text.includes('021000021'), false);
    assert.equal(text.includes('123456789'), false);
    assert.equal(text.includes('123456789012'), false);
    assert.equal(text.includes('123 45 6789'), false);
    assert.equal(text.includes('12 3456789'), false);
    assertNoUnmaskedPii(masked);
    assert.throws(() => assertNoUnmaskedPii(raw), (e: unknown) => e instanceof WorkpapersError && e.code === 'PII_UNMASKED');
    assert.throws(
      () => assertNoUnmaskedPii({ routing: 21000021 }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'PII_UNMASKED',
    );
  });

  it('archive verifier rejects unmasked keyed bank numbers after a masked:true lie', () => {
    const store: WorkpapersStore = {
      ...createEmptyStore('CPA'),
      clients: [{ clientId: 'acme', displayName: 'Acme' }],
      engagements: [engagement({
        engagementId: 'acme-2026', clientId: 'acme', year: 2026,
        clientMetadata: { displayName: 'Acme' },
      })],
    };
    const leaked = exportClientWorkpapersArchive(store, 'acme', { mask: false });
    const poisoned = {
      ...leaked,
      masked: true,
      artifacts: leaked.artifacts.map((row, i) => i === 0
        ? { ...row, payload: { clientId: 'acme', routing: 21000021, acct_no: '99887766' } }
        : row),
    };
    assert.throws(
      () => verifyClientWorkpapersArchive(poisoned),
      (e: unknown) => e instanceof WorkpapersError && (e.code === 'PII_UNMASKED' || e.code === 'ARCHIVE_TAMPERED'),
    );
  });

  it('excludes nested foreign clientId records from archive export and YoY rollover', () => {
    const store: WorkpapersStore = {
      ...createEmptyStore('CPA'),
      clients: [{ clientId: 'c1', displayName: 'C1' }, { clientId: 'c2', displayName: 'C2' }],
      engagements: [engagement({
        engagementId: 'c1-2026',
        clientId: 'c1',
        year: 2026,
        trialBalance: [
          ...ADJUSTED_TB.map((row) => ({ ...row, clientId: 'c1' })),
          { accountCode: '9999', accountName: 'Beta secret', balanceCents: 1, clientId: 'c2' },
        ],
        adjustedTrialBalance: [
          ...ADJUSTED_TB.map((row) => ({ ...row, clientId: 'c1' })),
          { accountCode: '8888', accountName: 'Beta leak', balanceCents: 2, clientId: 'c2' },
        ],
      })],
    };
    const archive = exportClientWorkpapersArchive(store, 'c1', { mask: false });
    const payload = JSON.stringify(archive);
    assert.equal(payload.includes('Beta secret'), false);
    assert.equal(payload.includes('Beta leak'), false);
    const rolled = rolloverClientEngagementYear(store, { clientId: 'c1', sourceYear: 2026 });
    assert.equal(rolled.engagement.trialBalance.some((row) => row.accountCode === '8888' || row.clientId === 'c2'), false);
    assert.equal(rolled.engagement.openingBalances.every((row) => row.clientId === undefined || row.clientId === 'c1'), true);
    assert.equal(rolled.engagement.trialBalance.find((row) => row.accountCode === '1010')?.clientId, 'c1');
  });

  it('does not copy Final FS RJE reclasses into adjusted TB when adjusted is omitted', () => {
    const resolved = resolveCreateTrialBalances({
      year: 2025,
      periodEnd: '2025-12-31',
      clientMetadata: { displayName: 'Acme' },
      trialBalance: FINAL_FS_TB,
      unadjustedTrialBalance: ADJUSTED_TB,
      finalFsTrialBalance: FINAL_FS_TB,
    });
    assert.equal(resolved.adjustedTrialBalance.find((row) => row.accountCode === '1100')?.balanceCents, 18_500_000);
    assert.equal(resolved.finalFsTrialBalance.find((row) => row.accountCode === '1100')?.balanceCents, 18_915_000);
    const picked = selectRolloverTrialBalance({
      trialBalance: FINAL_FS_TB,
      unadjustedTrialBalance: ADJUSTED_TB,
      adjustedTrialBalance: FINAL_FS_TB,
      finalFsTrialBalance: FINAL_FS_TB,
    });
    assert.equal(picked.find((row) => row.accountCode === '1100')?.balanceCents, 18_500_000);
    assert.throws(
      () => selectRolloverTrialBalance({
        trialBalance: FINAL_FS_TB,
        adjustedTrialBalance: FINAL_FS_TB,
        finalFsTrialBalance: FINAL_FS_TB,
      }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
    );
    const omitted = resolveCreateTrialBalances({
      year: 2025,
      periodEnd: '2025-12-31',
      clientMetadata: { displayName: 'Acme' },
      trialBalance: FINAL_FS_TB,
      finalFsTrialBalance: FINAL_FS_TB,
    });
    assert.equal(omitted.adjustedTrialBalance.some((row) => row.accountCode === '1100' && row.balanceCents === 18_915_000), false);

    const dir = mkdtempSync(join(tmpdir(), 'swp-wave8-rje-'));
    try {
      const store = initStore(dir, 'CPA');
      const ctx = { dataDir: dir, seat: { seatId: 'p1', role: 'partner' as const, allowedClientIds: ['acme'] }, store };
      const created = createEngagement(ctx, {
        clientId: 'acme', year: 2025, periodEnd: '2025-12-31',
        clientMetadata: { displayName: 'Acme' },
        trialBalance: FINAL_FS_TB,
        unadjustedTrialBalance: ADJUSTED_TB,
        finalFsTrialBalance: FINAL_FS_TB,
        leadSheetMappings: { '3100': 'EE', '4000': '10', '6100': '30' },
      });
      assert.equal(created.adjustedTrialBalance.find((row) => row.accountCode === '1100')?.balanceCents, 18_500_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
