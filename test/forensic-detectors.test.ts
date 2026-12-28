import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseForensicBundle, runForensicScan } from '../src/index.ts';

function scan(bundle: Record<string, unknown>) {
  return runForensicScan(parseForensicBundle(bundle));
}

const cashEquity = [
  { accountCode: '1000', accountName: 'Cash', balanceCents: 80_000_00 },
  { accountCode: '3000', accountName: 'Members Equity', balanceCents: -80_000_00 },
];

describe('Forensic detector families', () => {
  it('foots a clean FA rollforward at $0.00 and flags a cost break', () => {
    const clean = scan({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 40_000_00 },
        { accountCode: '1500', accountName: 'Equipment', balanceCents: 50_000_00 },
        { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -10_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: -80_000_00 },
      ],
      priorTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 50_000_00 },
        { accountCode: '1500', accountName: 'Equipment', balanceCents: 40_000_00 },
        { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -5_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: -85_000_00 },
      ],
      gl: [
        { lineId: 'A1', txnId: 'ADD', date: '2026-06-01', accountCode: '1500', accountName: 'Equipment', debitCents: 10_000_00, creditCents: 0, memo: 'Addition', vendor: '' },
        { lineId: 'A2', txnId: 'ADD', date: '2026-06-01', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 10_000_00, memo: 'Addition', vendor: '' },
        { lineId: 'D1', txnId: 'DEP', date: '2026-12-31', accountCode: '6800', accountName: 'Depreciation Expense', debitCents: 5_000_00, creditCents: 0, memo: 'Dep', vendor: '' },
        { lineId: 'D2', txnId: 'DEP', date: '2026-12-31', accountCode: '1900', accountName: 'Accumulated Depreciation', debitCents: 0, creditCents: 5_000_00, memo: 'Dep', vendor: '' },
      ],
      fixedAssetSchedule: {
        beginningCostCents: 40_000_00,
        beginningAccumDepCents: 5_000_00,
        additionsCents: 10_000_00,
        disposalsCostCents: 0,
        disposalsAccumDepCents: 0,
        depreciationCents: 5_000_00,
        endingCostCents: 50_000_00,
        endingAccumDepCents: 10_000_00,
      },
    });
    assert.equal(clean.faRollforward?.badge, 'TIED');
    assert.equal(clean.faRollforward?.costVarianceCents, 0);

    const broken = scan({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1500', accountName: 'Equipment', balanceCents: 50_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: -50_000_00 },
      ],
      fixedAssetSchedule: {
        beginningCostCents: 40_000_00,
        beginningAccumDepCents: 0,
        additionsCents: 10_000_00,
        disposalsCostCents: 0,
        disposalsAccumDepCents: 0,
        depreciationCents: 0,
        endingCostCents: 49_000_00,
        endingAccumDepCents: 0,
      },
    });
    assert.equal(broken.faRollforward?.badge, 'CPA_EXCEPTION');
    assert.ok(broken.findings.some((f) => f.family === 'FIXED_ASSET' && f.badge === 'CPA_EXCEPTION'));
  });

  it('hunts disposal proceeds credited to FA and drafts a balanced proposed AJE', () => {
    const result = scan({
      asOfDate: '2026-12-31',
      currentTb: cashEquity,
      gl: [
        { lineId: 'P1', txnId: 'SALE1', date: '2026-08-15', accountCode: '1000', accountName: 'Cash', debitCents: 8_000_00, creditCents: 0, memo: 'Sold truck', vendor: 'Buyer' },
        { lineId: 'P2', txnId: 'SALE1', date: '2026-08-15', accountCode: '1500', accountName: 'Equipment', debitCents: 0, creditCents: 8_000_00, memo: 'Sold truck', vendor: 'Buyer' },
      ],
    });
    assert.ok(result.findings.some((f) => f.title.includes('Disposal proceeds')));
    const aje = result.proposedAjes.find((a) => a.detector === 'FA_DISPOSAL_PROCEEDS');
    assert.ok(aje);
    assert.equal(aje?.status, 'proposed');
    assert.equal(aje?.totalDebitCents, aje?.totalCreditCents);
    assert.equal(aje?.totalDebitCents, 8_000_00);
  });

  it('capitalizes repairs above de minimis and hunts buried misc gain/loss', () => {
    const result = scan({
      asOfDate: '2026-12-31',
      currentTb: cashEquity,
      gl: [
        { lineId: 'R1', txnId: 'R1', date: '2026-05-01', accountCode: '6200', accountName: 'Repairs & Maintenance', debitCents: 3_200_00, creditCents: 0, memo: 'HVAC compressor replacement', vendor: 'CoolAir' },
        { lineId: 'M1', txnId: 'M1', date: '2026-09-01', accountCode: '7900', accountName: 'Miscellaneous Income', debitCents: 0, creditCents: 1_500_00, memo: 'sold old trailer', vendor: '' },
      ],
    });
    assert.ok(result.proposedAjes.some((a) => a.detector === 'FA_EXPENSED_CAPITAL'));
    assert.ok(result.findings.some((f) => f.title.includes('buried')));
  });

  it('detects an RE rollforward break at exact cents and drafts a proposed PPA', () => {
    const result = scan({
      asOfDate: '2026-12-31',
      currentTb: cashEquity,
      retainedEarnings: {
        priorEndingRetainedEarningsCents: 100_000_00,
        priorNetIncomeCents: 20_000_00,
        distributionsCents: 5_000_00,
        currentBeginningRetainedEarningsCents: 114_000_00,
      },
      gl: [
        { lineId: 'E1', txnId: 'PY', date: '2025-12-31', accountCode: '3200', accountName: 'Retained Earnings', debitCents: 1_000_00, creditCents: 0, memo: 'prior edit', vendor: '' },
      ],
    });
    assert.equal(result.reRollforward?.breakCents, -1_000_00);
    assert.equal(result.reRollforward?.badge, 'CPA_EXCEPTION');
    const ppa = result.proposedAjes.find((a) => a.detector === 'RE_PRIOR_PERIOD');
    assert.equal(ppa?.status, 'proposed');
    assert.equal(ppa?.totalDebitCents, 1_000_00);
  });

  it('tags prior-return RE drift within $1 as ROUNDING_VARIANCE and over tolerance as CPA_EXCEPTION', () => {
    const base = {
      asOfDate: '2026-12-31',
      currentTb: cashEquity,
      retainedEarnings: {
        priorEndingRetainedEarningsCents: 50_000_50,
        priorNetIncomeCents: 0,
        distributionsCents: 0,
        currentBeginningRetainedEarningsCents: 50_000_50,
      },
    };
    const rounding = scan({ ...base, priorReturn: { endingRetainedEarningsCents: 50_000_00 } });
    assert.ok(rounding.findings.some((f) => f.badge === 'ROUNDING_VARIANCE'));
    const exception = scan({ ...base, priorReturn: { endingRetainedEarningsCents: 49_998_00 } });
    assert.ok(exception.findings.some((f) => f.family === 'RETAINED_EARNINGS' && f.badge === 'CPA_EXCEPTION'));
  });

  it('flags YoY new/disappeared/variance accounts and emits PBC questions', () => {
    const result = scan({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 10_000_00 },
        { accountCode: '6100', accountName: 'Office Expense', balanceCents: 20_000_00 },
        { accountCode: '6200', accountName: 'Software Subscriptions', balanceCents: 6_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: -36_000_00 },
      ],
      priorTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 10_000_00 },
        { accountCode: '6100', accountName: 'Office Expense', balanceCents: 8_000_00 },
        { accountCode: '6300', accountName: 'Travel', balanceCents: 4_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: -22_000_00 },
      ],
      config: { minDollarVarianceCents: 5_000_00, minPercentVarianceBps: 1000 },
    });
    assert.ok(result.yoyLines.some((l) => l.accountCode === '6200' && l.flag === 'NEW'));
    assert.ok(result.yoyLines.some((l) => l.accountCode === '6300' && l.flag === 'DISAPPEARED'));
    assert.ok(result.yoyLines.some((l) => l.accountCode === '6100' && l.flag === 'VARIANCE'));
    assert.ok(result.pbcQuestions.some((q) => q.accountCode === '6100' && q.prompt.includes('year-over-year')));
    assert.match(result.reportText, /CLIENT QUESTIONS \(PBC\)/);
  });

  it('flags loan split misses, abnormal balances, owner draws, and stale payroll', () => {
    const result = scan({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: -2_000_00 },
        { accountCode: '2100', accountName: 'Payroll Liabilities', balanceCents: -1_500_00 },
        { accountCode: '2500', accountName: 'Note Payable', balanceCents: -10_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: 13_500_00 },
      ],
      gl: [
        { lineId: 'L1', txnId: 'LOAN1', date: '2026-07-01', accountCode: '7100', accountName: 'Interest Expense', debitCents: 1_200_00, creditCents: 0, memo: 'loan payment', vendor: 'First Bank' },
        { lineId: 'L2', txnId: 'LOAN1', date: '2026-07-01', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 1_200_00, memo: 'loan payment', vendor: 'First Bank' },
        { lineId: 'O1', txnId: 'OWN1', date: '2026-04-12', accountCode: '6100', accountName: 'Office Expense', debitCents: 450_00, creditCents: 0, memo: 'owner personal ATM withdrawal', vendor: 'Owner' },
        { lineId: 'O2', txnId: 'OWN1', date: '2026-04-12', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 450_00, memo: 'owner personal ATM withdrawal', vendor: 'Owner' },
      ],
    });
    assert.ok(result.findings.some((f) => f.title.includes('principal/interest')));
    assert.ok(result.findings.some((f) => f.title.includes('Abnormal balance')));
    assert.ok(result.findings.some((f) => f.title.includes('owner draw')));
    assert.ok(result.findings.some((f) => f.title.includes('payroll')));
    assert.ok(result.pbcQuestions.some((q) => q.questionId.startsWith('PBC-LN-')));
  });
});
