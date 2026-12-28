import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  importGeneralLedgerFile,
  importGeneralLedgerText,
  parseForensicBundle,
  resolveForensicConfig,
  runForensicScan,
} from '../src/index.ts';
import { classifyAccount } from '../src/domain/forensic/index.ts';
import { runCli } from '../src/cli/main.ts';

const balancedCash = [
  { accountCode: '1000', accountName: 'Cash', balanceCents: 10_000_00 },
  { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -10_000_00 },
];

describe('Forensic coverage edges', () => {
  it('accepts custom stale-payroll days and rejects zero', () => {
    const cfg = resolveForensicConfig('2026-12-31', '2026-01-01', { stalePayrollDays: 30 });
    assert.equal(cfg.stalePayrollDays, 30);
    assert.throws(() => resolveForensicConfig('2026-12-31', '2026-01-01', { stalePayrollDays: 0 }));
  });

  it('derives FA rollforward from TB/GL when no schedule is supplied', () => {
    const result = runForensicScan(parseForensicBundle({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 20_000_00 },
        { accountCode: '1500', accountName: 'Equipment', balanceCents: 30_000_00 },
        { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -6_000_00 },
        { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -44_000_00 },
      ],
      priorTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 25_000_00 },
        { accountCode: '1500', accountName: 'Equipment', balanceCents: 25_000_00 },
        { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -3_000_00 },
        { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -47_000_00 },
      ],
      gl: [
        { lineId: '1', txnId: 'A', date: '2026-02-01', accountCode: '1500', accountName: 'Equipment', debitCents: 5_000_00, creditCents: 0, memo: 'add', vendor: '' },
        { lineId: '2', txnId: 'A', date: '2026-02-01', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 5_000_00, memo: 'add', vendor: '' },
        { lineId: '3', txnId: 'D', date: '2026-12-31', accountCode: '6800', accountName: 'Depreciation Expense', debitCents: 3_000_00, creditCents: 0, memo: 'dep', vendor: '' },
        { lineId: '4', txnId: 'D', date: '2026-12-31', accountCode: '1900', accountName: 'Accumulated Depreciation', debitCents: 0, creditCents: 3_000_00, memo: 'dep', vendor: '' },
      ],
    }));
    assert.equal(result.faRollforward?.additionsCents, 5_000_00);
    assert.equal(result.faRollforward?.badge, 'TIED');
  });

  it('renders empty report sections and classifies unmatched account codes', () => {
    const result = runForensicScan(parseForensicBundle({
      asOfDate: '2026-12-31',
      currentTb: balancedCash,
      retainedEarnings: {
        priorEndingRetainedEarningsCents: 10_000_00,
        priorNetIncomeCents: 0,
        distributionsCents: 0,
        currentBeginningRetainedEarningsCents: 10_000_00,
      },
    }));
    assert.match(result.reportText, /None\./);
    assert.equal(classifyAccount('ZZ', 'Mystery'), 'other');
    assert.equal(classifyAccount('150012', 'Asset 1500'), 'fixed_asset_cost');
  });

  it('imports a GL file and fail-closes on empty or headerless CSV', () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-gl-'));
    try {
      const path = join(dir, 'gl.csv');
      writeFileSync(path, 'accountCode,date,amount\n1000,2026-01-02,12.34\n');
      const rows = importGeneralLedgerFile(path);
      assert.equal(rows[0]?.debitCents, 1_234);
      assert.throws(() => importGeneralLedgerText(''));
      assert.throws(() => importGeneralLedgerText('foo,bar\n1,2\n'));
      assert.throws(() => importGeneralLedgerText('accountCode,date\n'));
      assert.throws(() => importGeneralLedgerText(JSON.stringify({ nope: true })));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps a recently cleared payroll liability off the stale list and flags loan-only payments', () => {
    const result = runForensicScan(parseForensicBundle({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 8_000_00 },
        { accountCode: '2100', accountName: 'Payroll Liabilities', balanceCents: -500_00 },
        { accountCode: '2500', accountName: 'Note Payable', balanceCents: -4_000_00 },
        { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -3_500_00 },
      ],
      gl: [
        { lineId: 'P1', txnId: 'PAY', date: '2026-12-20', accountCode: '2100', accountName: 'Payroll Liabilities', debitCents: 200_00, creditCents: 0, memo: '941 deposit', vendor: 'IRS' },
        { lineId: 'P2', txnId: 'PAY', date: '2026-12-20', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 200_00, memo: '941 deposit', vendor: 'IRS' },
        { lineId: 'N1', txnId: 'NOTE', date: '2026-11-01', accountCode: '2500', accountName: 'Note Payable', debitCents: 900_00, creditCents: 0, memo: 'note pmt', vendor: 'Lender' },
        { lineId: 'N2', txnId: 'NOTE', date: '2026-11-01', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 900_00, memo: 'note pmt', vendor: 'Lender' },
      ],
    }));
    assert.equal(result.findings.some((f) => f.title.includes('payroll')), false);
    assert.ok(result.findings.some((f) => f.title.includes('principal/interest')));
  });

  it('runs forensic-scan from TB/GL overlays and exports AJEs from a raw bundle', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-fx-cli-'));
    try {
      const tb = join(dir, 'tb.json');
      const gl = join(dir, 'gl.csv');
      const bundle = join(dir, 'bundle.json');
      writeFileSync(tb, JSON.stringify(balancedCash));
      writeFileSync(gl, 'date,accountCode,accountName,debit,credit,memo,txnId\n2026-05-01,6200,Repairs,6000.00,0,roof improvement,R1\n2026-05-01,1000,Cash,0,6000.00,roof improvement,R1\n');
      writeFileSync(bundle, JSON.stringify({
        asOfDate: '2026-12-31',
        currentTb: balancedCash,
        gl: [
          { lineId: 'R1', txnId: 'R1', date: '2026-05-01', accountCode: '6200', accountName: 'Repairs & Maintenance', debitCents: 600_000, creditCents: 0, memo: 'roof improvement', vendor: '' },
        ],
      }));
      const scan = await runCli(['forensic-scan', '--tb', tb, '--gl', gl, '--as-of', '2026-12-31', '--rounding-tolerance-cents', '50']);
      assert.equal(scan.exitCode, 0);
      const overlay = JSON.parse(scan.stdout) as { proposedAjes: { ajeId: string }[] };
      assert.ok(overlay.proposedAjes.length >= 1);
      const bundleScan = await runCli(['forensic-scan', '--input', bundle]);
      const parsed = JSON.parse(bundleScan.stdout) as { proposedAjes: { ajeId: string }[] };
      const exported = await runCli([
        'forensic-export-aje', '--input', bundle, '--approved-ids', parsed.proposedAjes[0]?.ajeId ?? '', '--cpa-seat', 'partner-1',
      ]);
      assert.equal(exported.exitCode, 0);
      assert.equal((await runCli(['forensic-scan'])).exitCode, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tags prior-return FA rounding and flags FA cost above tolerance', () => {
    const schedule = {
      beginningCostCents: 10_000_50,
      beginningAccumDepCents: 1_000_00,
      additionsCents: 0,
      disposalsCostCents: 0,
      disposalsAccumDepCents: 0,
      depreciationCents: 0,
      endingCostCents: 10_000_50,
      endingAccumDepCents: 1_000_00,
    };
    const tb = [
      { accountCode: '1500', accountName: 'Equipment', balanceCents: 10_000_50 },
      { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -1_000_00 },
      { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -9_000_50 },
    ];
    const rounding = runForensicScan(parseForensicBundle({
      asOfDate: '2026-12-31',
      currentTb: tb,
      fixedAssetSchedule: schedule,
      priorReturn: { fixedAssetCostCents: 10_000_00, accumDepCents: 1_000_00 },
    }));
    assert.ok(rounding.findings.some((f) => f.badge === 'ROUNDING_VARIANCE'));
    const over = runForensicScan(parseForensicBundle({
      asOfDate: '2026-12-31',
      currentTb: tb,
      fixedAssetSchedule: schedule,
      priorReturn: { fixedAssetCostCents: 9_000_00, accumDepCents: 1_000_00 },
    }));
    assert.ok(over.findings.some((f) => f.family === 'FIXED_ASSET' && f.badge === 'CPA_EXCEPTION'));
  });
});
