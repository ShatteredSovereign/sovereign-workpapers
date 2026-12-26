/**
 * Construction Job Costing & Percentage-of-Completion (WIP) Engine (ASC 606 / IRC §460).
 * Strict integer-cent math with anticipated loss-contract provision, multi-year rollforward,
 * and deterministic sovereign-accounting AJE generation.
 */
import { createHash } from 'node:crypto';
import {
  FIXED8_SCALE,
  assertCents,
  assertIsoDate,
  assertNonEmptyText,
  assertNonNegativeCents,
  assertSafeId,
  divRoundHalfAway,
  mulCentsByRatio,
  sumCents,
} from '../core/index.ts';

const BPS_SCALE = 10_000;
const IDEMPOTENCY_HEX_LEN = 24;

/** Input definition for a single construction contract job. */
export interface WipJobInput {
  readonly jobId: string;
  readonly jobName: string;
  readonly baseContractCents: number;
  readonly approvedChangeOrdersCents: number;
  readonly costsIncurredToDateCents: number;
  readonly estimatedCostToCompleteCents: number;
  readonly billingsToDateCents: number;
  readonly priorCumulativeRevenueCents?: number;
  readonly priorCumulativeCostCents?: number;
}

/** Computed percentage-of-completion and rollforward metrics for one WIP job. */
export interface WipJobResult {
  readonly jobId: string;
  readonly jobName: string;
  readonly workpaperRef: string;
  readonly revisedContractCents: number;
  readonly costsIncurredToDateCents: number;
  readonly estimatedCostToCompleteCents: number;
  readonly totalEstimatedCostCents: number;
  readonly estimatedGrossProfitCents: number;
  readonly isLossContract: boolean;
  readonly percentCompleteBps: number;
  readonly percentCompleteFixed8: number;
  readonly earnedRevenueCents: number;
  readonly anticipatedLossProvisionCents: number;
  readonly recognizedCostCents: number;
  readonly recognizedGrossProfitCents: number;
  readonly billingsToDateCents: number;
  readonly underbillingsCents: number;
  readonly overbillingsCents: number;
  readonly currentYearRevenueCents: number;
  readonly currentYearCostCents: number;
  readonly currentYearGrossProfitCents: number;
}

/** Schedule-level summary across all WIP jobs. */
export interface WipScheduleSummary {
  readonly asOfDate: string;
  readonly workpaperRef: string;
  readonly jobs: readonly WipJobResult[];
  readonly totalRevisedContractCents: number;
  readonly totalCostsIncurredCents: number;
  readonly totalEarnedRevenueCents: number;
  readonly totalBillingsCents: number;
  readonly totalUnderbillingsCents: number;
  readonly totalOverbillingsCents: number;
  readonly totalLossProvisionCents: number;
  readonly totalCurrentYearRevenueCents: number;
  readonly totalCurrentYearGrossProfitCents: number;
}

/** Single debit/credit line compatible with sovereign-accounting JSON AJE import. */
export interface AccountingAjeLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly debitCents: number;
  readonly creditCents: number;
  readonly memo: string;
}

/** Deterministic balanced Adjusting Journal Entry for sovereign-accounting import. */
export interface SovereignAccountingAje {
  readonly schema: 'sovereign.accounting.aje.v1';
  readonly idempotencyKey: string;
  readonly entryDate: string;
  readonly workpaperRef: string;
  readonly description: string;
  readonly lines: readonly AccountingAjeLine[];
  readonly totalDebitCents: number;
  readonly totalCreditCents: number;
}

function computeCompletion(incurred: number, totalEst: number): { bps: number; fixed8: number } {
  if (totalEst === 0) return { bps: 0, fixed8: 0 };
  if (incurred >= totalEst) return { bps: BPS_SCALE, fixed8: FIXED8_SCALE };
  return {
    bps: divRoundHalfAway(BigInt(incurred) * BigInt(BPS_SCALE), BigInt(totalEst)),
    fixed8: divRoundHalfAway(BigInt(incurred) * BigInt(FIXED8_SCALE), BigInt(totalEst)),
  };
}

function computeEarnedRevenue(revised: number, incurred: number, totalEst: number): number {
  if (totalEst === 0 || incurred === 0) return 0;
  if (incurred >= totalEst) return revised;
  return mulCentsByRatio(revised, incurred, totalEst);
}

/** Compute ASC 606 / IRC §460 percentage-of-completion metrics for one construction job. */
function validateWipInput(input: WipJobInput) {
  const base = assertNonNegativeCents(input.baseContractCents, 'baseContractCents');
  const changes = assertCents(input.approvedChangeOrdersCents, 'approvedChangeOrdersCents');
  return {
    jobId: assertSafeId(input.jobId, 'jobId'),
    jobName: assertNonEmptyText(input.jobName, 'jobName'),
    revised: assertNonNegativeCents(base + changes, 'revisedContractCents'),
    incurred: assertNonNegativeCents(input.costsIncurredToDateCents, 'costsIncurredToDateCents'),
    toComplete: assertNonNegativeCents(input.estimatedCostToCompleteCents, 'estimatedCostToCompleteCents'),
    billings: assertNonNegativeCents(input.billingsToDateCents, 'billingsToDateCents'),
    priorRev: assertCents(input.priorCumulativeRevenueCents ?? 0, 'priorCumulativeRevenueCents'),
    priorCost: assertCents(input.priorCumulativeCostCents ?? 0, 'priorCumulativeCostCents'),
  };
}

/** Compute ASC 606 / IRC §460 percentage-of-completion metrics for one construction job. */
export function computeWipJob(input: WipJobInput, index = 1): WipJobResult {
  const v = validateWipInput(input);
  const totalEst = v.incurred + v.toComplete;
  const estGp = v.revised - totalEst;
  const isLossContract = estGp < 0;
  const { bps, fixed8 } = computeCompletion(v.incurred, totalEst);
  const earnedRev = computeEarnedRevenue(v.revised, v.incurred, totalEst);
  const lossProv = isLossContract ? Math.max(0, earnedRev - v.incurred - estGp) : 0;
  const recognizedCost = v.incurred + lossProv;
  const recognizedGp = earnedRev - recognizedCost;
  const diff = earnedRev - v.billings;
  return {
    jobId: v.jobId,
    jobName: v.jobName,
    workpaperRef: `WP-WIP-${String(index).padStart(2, '0')}`,
    revisedContractCents: v.revised,
    costsIncurredToDateCents: v.incurred,
    estimatedCostToCompleteCents: v.toComplete,
    totalEstimatedCostCents: totalEst,
    estimatedGrossProfitCents: estGp,
    isLossContract,
    percentCompleteBps: bps,
    percentCompleteFixed8: fixed8,
    earnedRevenueCents: earnedRev,
    anticipatedLossProvisionCents: lossProv,
    recognizedCostCents: recognizedCost,
    recognizedGrossProfitCents: recognizedGp,
    billingsToDateCents: v.billings,
    underbillingsCents: diff > 0 ? diff : 0,
    overbillingsCents: diff < 0 ? -diff : 0,
    currentYearRevenueCents: earnedRev - v.priorRev,
    currentYearCostCents: recognizedCost - v.priorCost,
    currentYearGrossProfitCents: recognizedGp - (v.priorRev - v.priorCost),
  };
}

/** Compute the full multi-job Construction WIP schedule summary. */
export function computeWipSchedule(asOfDate: string, jobs: readonly WipJobInput[]): WipScheduleSummary {
  const safeDate = assertIsoDate(asOfDate, 'asOfDate');
  const results = jobs.map((job, i) => computeWipJob(job, i + 1));
  return {
    asOfDate: safeDate,
    workpaperRef: 'WP-WIP-01',
    jobs: results,
    totalRevisedContractCents: sumCents(results.map((j) => j.revisedContractCents)),
    totalCostsIncurredCents: sumCents(results.map((j) => j.costsIncurredToDateCents)),
    totalEarnedRevenueCents: sumCents(results.map((j) => j.earnedRevenueCents)),
    totalBillingsCents: sumCents(results.map((j) => j.billingsToDateCents)),
    totalUnderbillingsCents: sumCents(results.map((j) => j.underbillingsCents)),
    totalOverbillingsCents: sumCents(results.map((j) => j.overbillingsCents)),
    totalLossProvisionCents: sumCents(results.map((j) => j.anticipatedLossProvisionCents)),
    totalCurrentYearRevenueCents: sumCents(results.map((j) => j.currentYearRevenueCents)),
    totalCurrentYearGrossProfitCents: sumCents(results.map((j) => j.currentYearGrossProfitCents)),
  };
}

interface BalancedPairSpec {
  readonly debit: readonly [string, string];
  readonly credit: readonly [string, string];
  readonly amountCents: number;
  readonly memo: string;
}

function pushBalancedPair(lines: AccountingAjeLine[], spec: BalancedPairSpec): void {
  if (spec.amountCents <= 0) return;
  lines.push({ accountCode: spec.debit[0], accountName: spec.debit[1], debitCents: spec.amountCents, creditCents: 0, memo: spec.memo });
  lines.push({ accountCode: spec.credit[0], accountName: spec.credit[1], debitCents: 0, creditCents: spec.amountCents, memo: spec.memo });
}

/** Generate a deterministic, balanced year-end WIP Adjusting Journal Entry for sovereign-accounting. */
export function generateWipAdjustingEntries(summary: WipScheduleSummary): SovereignAccountingAje {
  const lines: AccountingAjeLine[] = [];
  pushBalancedPair(lines, {
    debit: ['1250', 'Costs & Estimated Earnings in Excess of Billings (Underbillings)'],
    credit: ['4010', 'Construction Contract Revenue — WIP Adjustment'],
    amountCents: summary.totalUnderbillingsCents,
    memo: `Record underbillings per ${summary.workpaperRef} as of ${summary.asOfDate}`,
  });
  pushBalancedPair(lines, {
    debit: ['4010', 'Construction Contract Revenue — WIP Adjustment'],
    credit: ['2250', 'Billings in Excess of Costs & Estimated Earnings (Overbillings)'],
    amountCents: summary.totalOverbillingsCents,
    memo: `Record overbillings per ${summary.workpaperRef} as of ${summary.asOfDate}`,
  });
  pushBalancedPair(lines, {
    debit: ['5090', 'Anticipated Contract Loss Provision (ASC 606)'],
    credit: ['2260', 'Accrued Anticipated Contract Loss Liability'],
    amountCents: summary.totalLossProvisionCents,
    memo: `Accrue anticipated loss provision per ${summary.workpaperRef}`,
  });
  const totalDebitCents = sumCents(lines.map((l) => l.debitCents));
  const totalCreditCents = sumCents(lines.map((l) => l.creditCents));
  const idempotencyKey = createHash('sha256')
    .update(JSON.stringify({ asOfDate: summary.asOfDate, lines }), 'utf8')
    .digest('hex')
    .slice(0, IDEMPOTENCY_HEX_LEN);
  return {
    schema: 'sovereign.accounting.aje.v1',
    idempotencyKey: `aje-wip-${idempotencyKey}`,
    entryDate: summary.asOfDate,
    workpaperRef: summary.workpaperRef,
    description: `Year-end Construction WIP & Loss Provision AJE (${summary.asOfDate})`,
    lines,
    totalDebitCents,
    totalCreditCents,
  };
}
