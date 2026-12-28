/**
 * Fixed asset cost and accumulated depreciation rollforward vs imported GL/TB.
 * Internal rollforward math must foot to exact $0.00.
 */
import { classifyAccount } from './account-class.ts';
import { findingId, makeFinding } from './findings.ts';
import { creditNormalPositive, sumGlWhere, sumTbWhere } from './gl-math.ts';
import { classifyExternalVariance, classifyInternalVariance, type TieOutDecision } from './tie-out.ts';
import type {
  FaRollforwardResult,
  ForensicFinding,
  ForensicScanInput,
  FixedAssetScheduleInput,
} from './types.ts';

function isFaCost(code: string, name: string): boolean {
  return classifyAccount(code, name) === 'fixed_asset_cost';
}

function isAccum(code: string, name: string): boolean {
  return classifyAccount(code, name) === 'accum_dep';
}

function isFaAccount(code: string, name: string): boolean {
  return isFaCost(code, name) || isAccum(code, name);
}

/** True when the scan input includes fixed-asset accounts or a FA schedule. */
export function hasFixedAssetAccounts(input: ForensicScanInput): boolean {
  if (input.fixedAssetSchedule !== null) return true;
  if (input.currentTb.some((a) => isFaAccount(a.accountCode, a.accountName))) return true;
  return input.gl.some((l) => isFaAccount(l.accountCode, l.accountName));
}

function deriveSchedule(input: ForensicScanInput): FixedAssetScheduleInput {
  const additions = sumGlWhere(input.gl, (l) => isFaCost(l.accountCode, l.accountName) && l.debitCents > 0);
  const disposals = -sumGlWhere(input.gl, (l) => isFaCost(l.accountCode, l.accountName) && l.creditCents > 0);
  const dep = -sumGlWhere(input.gl, (l) => isAccum(l.accountCode, l.accountName) && l.creditCents > 0);
  const dispAd = sumGlWhere(input.gl, (l) => isAccum(l.accountCode, l.accountName) && l.debitCents > 0);
  const endingCost = sumTbWhere(input.currentTb, (a) => isFaCost(a.accountCode, a.accountName));
  const endingAd = creditNormalPositive(sumTbWhere(input.currentTb, (a) => isAccum(a.accountCode, a.accountName)));
  const beginningCost = input.priorTb.length === 0
    ? endingCost - additions + disposals
    : sumTbWhere(input.priorTb, (a) => isFaCost(a.accountCode, a.accountName));
  const beginningAd = input.priorTb.length === 0
    ? endingAd - dep + dispAd
    : creditNormalPositive(sumTbWhere(input.priorTb, (a) => isAccum(a.accountCode, a.accountName)));
  return {
    beginningCostCents: beginningCost,
    beginningAccumDepCents: beginningAd,
    additionsCents: additions,
    disposalsCostCents: disposals,
    disposalsAccumDepCents: dispAd,
    depreciationCents: dep,
    endingCostCents: endingCost,
    endingAccumDepCents: endingAd,
  };
}

function pushTieFinding(findings: ForensicFinding[], tie: TieOutDecision, index: number, title: string): void {
  if (tie.badge === 'TIED') return;
  findings.push(makeFinding({
    findingId: findingId('FA', index),
    family: 'FIXED_ASSET',
    badge: tie.badge,
    title,
    detail: tie.auditNote,
    amountCents: tie.varianceCents,
    accountCode: '1500',
    accountName: 'Fixed Assets',
    supportingLineIds: [],
    auditNotes: [tie.auditNote],
  }));
}

function collectInternalFindings(sched: FixedAssetScheduleInput, tbCost: number, tbAd: number): ForensicFinding[] {
  const computedCost = sched.beginningCostCents + sched.additionsCents - sched.disposalsCostCents;
  const computedAd = sched.beginningAccumDepCents + sched.depreciationCents - sched.disposalsAccumDepCents;
  const ties: readonly { tie: TieOutDecision; title: string }[] = [
    { tie: classifyInternalVariance(computedCost - sched.endingCostCents, 'FA cost rollforward'), title: 'Fixed asset rollforward break' },
    { tie: classifyInternalVariance(computedAd - sched.endingAccumDepCents, 'FA accum-dep rollforward'), title: 'Fixed asset rollforward break' },
    { tie: classifyInternalVariance(sched.endingCostCents - tbCost, 'FA cost vs TB'), title: 'Fixed asset rollforward break' },
    { tie: classifyInternalVariance(sched.endingAccumDepCents - tbAd, 'FA accum-dep vs TB'), title: 'Fixed asset rollforward break' },
  ];
  const findings: ForensicFinding[] = [];
  ties.forEach((row, i) => { pushTieFinding(findings, row.tie, i + 1, row.title); });
  return findings;
}

function collectPriorReturnFindings(input: ForensicScanInput, sched: FixedAssetScheduleInput, start: number): ForensicFinding[] {
  const prior = input.priorReturn;
  if (prior === null) return [];
  const findings: ForensicFinding[] = [];
  const pairs: readonly { label: string; books: number; ext: number | null }[] = [
    { label: 'Prior-return FA cost', books: sched.beginningCostCents, ext: prior.fixedAssetCostCents },
    { label: 'Prior-return accum dep', books: sched.beginningAccumDepCents, ext: prior.accumDepCents },
  ];
  let n = start;
  for (const pair of pairs) {
    if (pair.ext === null) continue;
    const tie = classifyExternalVariance(pair.books - pair.ext, input.config.roundingToleranceCents, pair.label);
    pushTieFinding(findings, tie, n, pair.label);
    if (tie.badge !== 'TIED') n += 1;
  }
  return findings;
}

function badgeFromFindings(findings: readonly ForensicFinding[]): FaRollforwardResult['badge'] {
  if (findings.some((f) => f.badge === 'CPA_EXCEPTION')) return 'CPA_EXCEPTION';
  if (findings.some((f) => f.badge === 'ROUNDING_VARIANCE')) return 'ROUNDING_VARIANCE';
  return 'TIED';
}

function buildResult(sched: FixedAssetScheduleInput, tbCost: number, tbAd: number, badge: FaRollforwardResult['badge']): FaRollforwardResult {
  const computedCost = sched.beginningCostCents + sched.additionsCents - sched.disposalsCostCents;
  const computedAd = sched.beginningAccumDepCents + sched.depreciationCents - sched.disposalsAccumDepCents;
  return {
    beginningCostCents: sched.beginningCostCents,
    additionsCents: sched.additionsCents,
    disposalsCostCents: sched.disposalsCostCents,
    endingCostCents: sched.endingCostCents,
    computedEndingCostCents: computedCost,
    costVarianceCents: computedCost - sched.endingCostCents,
    beginningAccumDepCents: sched.beginningAccumDepCents,
    depreciationCents: sched.depreciationCents,
    disposalsAccumDepCents: sched.disposalsAccumDepCents,
    endingAccumDepCents: sched.endingAccumDepCents,
    computedEndingAccumDepCents: computedAd,
    accumVarianceCents: computedAd - sched.endingAccumDepCents,
    tbCostCents: tbCost,
    tbAccumDepCents: tbAd,
    badge,
  };
}

/** Reconcile FA cost/accum-dep rollforward against TB and optional prior-return amounts. */
export function reconcileFixedAssetRollforward(input: ForensicScanInput): {
  readonly result: FaRollforwardResult;
  readonly findings: readonly ForensicFinding[];
} {
  const sched = input.fixedAssetSchedule ?? deriveSchedule(input);
  const tbCost = sumTbWhere(input.currentTb, (a) => isFaCost(a.accountCode, a.accountName));
  const tbAd = creditNormalPositive(sumTbWhere(input.currentTb, (a) => isAccum(a.accountCode, a.accountName)));
  const findings = [...collectInternalFindings(sched, tbCost, tbAd), ...collectPriorReturnFindings(input, sched, 5)];
  return { result: buildResult(sched, tbCost, tbAd, badgeFromFindings(findings)), findings };
}
