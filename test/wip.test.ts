import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWipJob,
  computeWipSchedule,
  generateWipAdjustingEntries,
} from '../src/index.ts';

describe('Construction WIP & Percentage-of-Completion (ASC 606 / IRC §460)', () => {
  it('computes profitable underbilled and overbilled jobs with multi-year rollforward', () => {
    const summary = computeWipSchedule('2026-12-31', [
      {
        jobId: 'JOB-101',
        jobName: 'Bridge Deck Retrofit',
        baseContractCents: 100_000_00,
        approvedChangeOrdersCents: 20_000_00,
        costsIncurredToDateCents: 45_000_00,
        estimatedCostToCompleteCents: 45_000_00,
        billingsToDateCents: 50_000_00,
        priorCumulativeRevenueCents: 20_000_00,
        priorCumulativeCostCents: 15_000_00,
      },
      {
        jobId: 'JOB-102',
        jobName: 'Refinery Piping Phase 2',
        baseContractCents: 80_000_00,
        approvedChangeOrdersCents: 0,
        costsIncurredToDateCents: 20_000_00,
        estimatedCostToCompleteCents: 40_000_00,
        billingsToDateCents: 35_000_00,
      },
    ]);

    const j1 = summary.jobs[0]!;
    assert.equal(j1.revisedContractCents, 120_000_00);
    assert.equal(j1.percentCompleteBps, 5_000);
    assert.equal(j1.earnedRevenueCents, 60_000_00);
    assert.equal(j1.underbillingsCents, 10_000_00);
    assert.equal(j1.overbillingsCents, 0);
    assert.equal(j1.currentYearRevenueCents, 40_000_00);
    assert.equal(j1.currentYearCostCents, 30_000_00);
    assert.equal(j1.currentYearGrossProfitCents, 10_000_00);

    const j2 = summary.jobs[1]!;
    assert.equal(j2.earnedRevenueCents, 26_666_67);
    assert.equal(j2.overbillingsCents, 8_333_33);
    assert.equal(j2.underbillingsCents, 0);

    const aje = generateWipAdjustingEntries(summary);
    assert.equal(aje.schema, 'sovereign.accounting.aje.v1');
    assert.equal(aje.totalDebitCents, aje.totalCreditCents);
    assert.equal(aje.totalDebitCents, summary.totalUnderbillingsCents + summary.totalOverbillingsCents);
    // Double-run determinism (FM-018)
    assert.equal(generateWipAdjustingEntries(summary).idempotencyKey, aje.idempotencyKey);
  });

  it('recognizes 100% of anticipated loss immediately on loss contracts (ASC 606 / IRC §460)', () => {
    const lossJob = computeWipJob({
      jobId: 'JOB-LOSS',
      jobName: 'Underbid Municipal Culvert',
      baseContractCents: 100_000_00,
      approvedChangeOrdersCents: 0,
      costsIncurredToDateCents: 60_000_00,
      estimatedCostToCompleteCents: 60_000_00,
      billingsToDateCents: 40_000_00,
    });

    assert.equal(lossJob.isLossContract, true);
    assert.equal(lossJob.totalEstimatedCostCents, 120_000_00);
    assert.equal(lossJob.estimatedGrossProfitCents, -20_000_00);
    assert.equal(lossJob.percentCompleteBps, 5_000);
    assert.equal(lossJob.earnedRevenueCents, 50_000_00);
    // Normal GP at 50% would be -10,000; full anticipated loss is -20,000 -> provision = 10,000
    assert.equal(lossJob.anticipatedLossProvisionCents, 10_000_00);
    assert.equal(lossJob.recognizedGrossProfitCents, -20_000_00);

    const summary = computeWipSchedule('2026-12-31', [
      {
        jobId: 'JOB-LOSS',
        jobName: 'Underbid Municipal Culvert',
        baseContractCents: 100_000_00,
        approvedChangeOrdersCents: 0,
        costsIncurredToDateCents: 60_000_00,
        estimatedCostToCompleteCents: 60_000_00,
        billingsToDateCents: 40_000_00,
      },
    ]);
    const aje = generateWipAdjustingEntries(summary);
    assert.equal(aje.totalDebitCents, aje.totalCreditCents);
    assert.ok(aje.lines.some((l) => l.accountCode === '5090' && l.debitCents === 10_000_00));
  });

  it('handles zero-cost unstarted jobs and 100% completed jobs cleanly', () => {
    const unstarted = computeWipJob({
      jobId: 'JOB-0',
      jobName: 'Mobilization Pending',
      baseContractCents: 50_000_00,
      approvedChangeOrdersCents: 0,
      costsIncurredToDateCents: 0,
      estimatedCostToCompleteCents: 0,
      billingsToDateCents: 0,
    });
    assert.equal(unstarted.percentCompleteBps, 0);
    assert.equal(unstarted.earnedRevenueCents, 0);

    const done = computeWipJob({
      jobId: 'JOB-DONE',
      jobName: 'Completed Warehouse',
      baseContractCents: 50_000_00,
      approvedChangeOrdersCents: 5_000_00,
      costsIncurredToDateCents: 44_000_00,
      estimatedCostToCompleteCents: 0,
      billingsToDateCents: 55_000_00,
    });
    assert.equal(done.percentCompleteBps, 10_000);
    assert.equal(done.earnedRevenueCents, 55_000_00);
    assert.equal(done.underbillingsCents, 0);
    assert.equal(done.overbillingsCents, 0);
  });
});
