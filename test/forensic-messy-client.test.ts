import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseForensicBundle, runForensicScan } from '../src/index.ts';

/** Realistic messy QuickBooks-style books covering all five detector families. */
function messyClientBundle() {
  return {
    asOfDate: '2026-12-31',
    periodStart: '2026-01-01',
    sourceErp: 'QUICKBOOKS',
    priorTb: [
      { accountCode: '1000', accountName: 'Business Checking', balanceCents: 42_000_00 },
      { accountCode: '1500', accountName: 'Equipment', balanceCents: 80_000_00 },
      { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -24_000_00 },
      { accountCode: '2100', accountName: 'Payroll Liabilities', balanceCents: -800_00 },
      { accountCode: '2500', accountName: 'Truck Loan Payable', balanceCents: -18_000_00 },
      { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -70_000_00 },
      { accountCode: '4000', accountName: 'Service Revenue', balanceCents: -9_200_00 },
    ],
    currentTb: [
      { accountCode: '1000', accountName: 'Business Checking', balanceCents: 31_450_00 },
      { accountCode: '1500', accountName: 'Equipment', balanceCents: 72_000_00 },
      { accountCode: '1900', accountName: 'Accumulated Depreciation', balanceCents: -28_000_00 },
      { accountCode: '2100', accountName: 'Payroll Liabilities', balanceCents: -1_250_00 },
      { accountCode: '2500', accountName: 'Truck Loan Payable', balanceCents: -18_000_00 },
      { accountCode: '3200', accountName: 'Retained Earnings', balanceCents: -61_200_00 },
      { accountCode: '4000', accountName: 'Service Revenue', balanceCents: -48_000_00 },
      { accountCode: '6100', accountName: 'Office Expense', balanceCents: 9_500_00 },
      { accountCode: '6200', accountName: 'Repairs & Maintenance', balanceCents: 12_800_00 },
      { accountCode: '6800', accountName: 'Depreciation Expense', balanceCents: 6_000_00 },
      { accountCode: '7100', accountName: 'Interest Expense', balanceCents: 4_200_00 },
      { accountCode: '7900', accountName: 'Miscellaneous Income', balanceCents: -1_500_00 },
      { accountCode: '3300', accountName: 'Owner Distributions', balanceCents: 22_000_00 },
    ],
    gl: [
      { lineId: 'G1', txnId: 'SALE-TRUCK', date: '2026-03-18', accountCode: '1000', accountName: 'Business Checking', debitCents: 8_000_00, creditCents: 0, memo: 'sold truck proceeds', vendor: 'Buyer LLC' },
      { lineId: 'G2', txnId: 'SALE-TRUCK', date: '2026-03-18', accountCode: '1500', accountName: 'Equipment', debitCents: 0, creditCents: 8_000_00, memo: 'sold truck proceeds', vendor: 'Buyer LLC' },
      { lineId: 'G3', txnId: 'ROOF', date: '2026-06-02', accountCode: '6200', accountName: 'Repairs & Maintenance', debitCents: 7_500_00, creditCents: 0, memo: 'roof improvement', vendor: 'Bayou Roofing' },
      { lineId: 'G4', txnId: 'ROOF', date: '2026-06-02', accountCode: '1000', accountName: 'Business Checking', debitCents: 0, creditCents: 7_500_00, memo: 'roof improvement', vendor: 'Bayou Roofing' },
      { lineId: 'G5', txnId: 'LOAN-JUL', date: '2026-07-01', accountCode: '7100', accountName: 'Interest Expense', debitCents: 1_150_00, creditCents: 0, memo: 'truck loan payment', vendor: 'Gulf Coast Bank' },
      { lineId: 'G6', txnId: 'LOAN-JUL', date: '2026-07-01', accountCode: '1000', accountName: 'Business Checking', debitCents: 0, creditCents: 1_150_00, memo: 'truck loan payment', vendor: 'Gulf Coast Bank' },
      { lineId: 'G7', txnId: 'DRAW', date: '2026-08-09', accountCode: '6100', accountName: 'Office Expense', debitCents: 620_00, creditCents: 0, memo: 'owner personal Costco', vendor: 'Owner' },
      { lineId: 'G8', txnId: 'DRAW', date: '2026-08-09', accountCode: '1000', accountName: 'Business Checking', debitCents: 0, creditCents: 620_00, memo: 'owner personal Costco', vendor: 'Owner' },
      { lineId: 'G9', txnId: 'MISC', date: '2026-03-18', accountCode: '7900', accountName: 'Miscellaneous Income', debitCents: 0, creditCents: 1_500_00, memo: 'sold old trailer', vendor: '' },
      { lineId: 'G10', txnId: 'PY-EDIT', date: '2025-12-28', accountCode: '3200', accountName: 'Retained Earnings', debitCents: 2_500_00, creditCents: 0, memo: 'client edited prior year', vendor: '' },
      { lineId: 'G11', txnId: 'DEP', date: '2026-12-31', accountCode: '6800', accountName: 'Depreciation Expense', debitCents: 6_000_00, creditCents: 0, memo: 'annual depreciation', vendor: '' },
      { lineId: 'G12', txnId: 'DEP', date: '2026-12-31', accountCode: '1900', accountName: 'Accumulated Depreciation', debitCents: 0, creditCents: 6_000_00, memo: 'annual depreciation', vendor: '' },
    ],
    fixedAssetSchedule: {
      beginningCostCents: 80_000_00,
      beginningAccumDepCents: 24_000_00,
      additionsCents: 0,
      disposalsCostCents: 8_000_00,
      disposalsAccumDepCents: 2_000_00,
      depreciationCents: 6_000_00,
      endingCostCents: 72_000_00,
      endingAccumDepCents: 28_000_00,
    },
    retainedEarnings: {
      priorEndingRetainedEarningsCents: 70_000_00,
      priorNetIncomeCents: 9_200_00,
      distributionsCents: 22_000_00,
      currentBeginningRetainedEarningsCents: 54_700_00,
    },
    priorReturn: {
      endingRetainedEarningsCents: 70_000_40,
      fixedAssetCostCents: 80_000_00,
      accumDepCents: 24_000_00,
    },
    config: {
      roundingToleranceCents: 100,
      minDollarVarianceCents: 5_000_00,
      minPercentVarianceBps: 1000,
      deMinimisCapitalizationCents: 250_000,
      deMinimisCapitalizationHighCents: 500_000,
    },
  };
}

describe('Messy client books forensic integration', () => {
  it('covers all five detector families, PBC schedule, rounding tags, and proposed AJEs', () => {
    const input = parseForensicBundle(messyClientBundle());
    const currentSum = input.currentTb.reduce((s, a) => s + a.balanceCents, 0);
    const priorSum = input.priorTb.reduce((s, a) => s + a.balanceCents, 0);
    assert.equal(currentSum, 0);
    assert.equal(priorSum, 0);

    const result = runForensicScan(input);
    assert.equal(result.faRollforward?.badge, 'TIED');
    assert.ok(result.findings.some((f) => f.family === 'FIXED_ASSET' && f.title.includes('Disposal proceeds')));
    assert.ok(result.findings.some((f) => f.family === 'FIXED_ASSET' && f.title.includes('capitalizable')));
    assert.equal(result.reRollforward?.breakCents, -2_500_00);
    assert.ok(result.findings.some((f) => f.family === 'RETAINED_EARNINGS' && f.badge === 'CPA_EXCEPTION'));
    assert.ok(result.findings.some((f) => f.badge === 'ROUNDING_VARIANCE'));
    assert.ok(result.findings.some((f) => f.family === 'YOY_ANALYTICS'));
    assert.ok(result.findings.some((f) => f.family === 'LOAN_ABNORMAL' && f.title.includes('principal/interest')));
    assert.ok(result.findings.some((f) => f.title.includes('owner draw')));
    assert.ok(result.findings.some((f) => f.title.includes('payroll')));
    assert.ok(result.pbcQuestions.length >= 4);
    assert.ok(result.pbcQuestions.every((q) => q.prompt.length > 20 && q.accountCode.length > 0));
    for (const aje of result.proposedAjes) {
      assert.equal(aje.status, 'proposed');
      assert.equal(aje.totalDebitCents, aje.totalCreditCents);
      assert.equal(aje.totalDebitCents - aje.totalCreditCents, 0);
    }
    assert.ok(result.proposedAjes.length >= 2);
    assert.match(result.reportText, /CPA EXCEPTIONS AND FINDINGS/);
    assert.match(result.reportText, /CLIENT QUESTIONS \(PBC\)/);
    assert.ok(result.escalationCandidates.length > 0);
    const again = runForensicScan(input);
    assert.deepEqual(again.proposedAjes.map((a) => a.ajeId), result.proposedAjes.map((a) => a.ajeId));
  });
});
