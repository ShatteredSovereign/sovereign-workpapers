/**
 * Retained earnings rollforward break detector with prior-period GL hunt.
 * Internal identity must hold at exact $0.00; prior-return tie-out uses rounding tolerance.
 */
import { formatCents } from '../../core/index.ts';
import { classifyAccount, isProfitAndLoss } from './account-class.ts';
import { draftProposedAje } from './aje-draft.ts';
import { findingId, makeFinding } from './findings.ts';
import { creditNormalPositive, sumTbWhere } from './gl-math.ts';
import { classifyExternalVariance, classifyInternalVariance } from './tie-out.ts';
import type {
  ForensicFinding,
  ForensicScanInput,
  ProposedForensicAje,
  ReRollforwardResult,
  RetainedEarningsInput,
} from './types.ts';

function plNetIncome(tb: ForensicScanInput['currentTb']): number {
  return -sumTbWhere(tb, (a) => isProfitAndLoss(classifyAccount(a.accountCode, a.accountName)));
}

function reBalance(tb: ForensicScanInput['currentTb']): number {
  return creditNormalPositive(sumTbWhere(tb, (a) => classifyAccount(a.accountCode, a.accountName) === 'retained_earnings'));
}

function distBalance(tb: ForensicScanInput['currentTb']): number {
  return sumTbWhere(tb, (a) => classifyAccount(a.accountCode, a.accountName) === 'distribution');
}

function deriveRe(input: ForensicScanInput): RetainedEarningsInput {
  const priorNi = input.priorTb.length === 0 ? 0 : plNetIncome(input.priorTb);
  const priorEnding = input.priorTb.length === 0 ? 0 : reBalance(input.priorTb);
  const distributions = distBalance(input.currentTb);
  const currentNi = plNetIncome(input.currentTb);
  const currentEnding = reBalance(input.currentTb);
  return {
    priorEndingRetainedEarningsCents: priorEnding,
    priorNetIncomeCents: priorNi,
    distributionsCents: distributions,
    currentBeginningRetainedEarningsCents: currentEnding - currentNi + distributions,
  };
}

function huntPriorEquity(input: ForensicScanInput): { ids: string[] } {
  const hits = input.gl.filter((l) => {
    const kind = classifyAccount(l.accountCode, l.accountName);
    const equity = kind === 'retained_earnings' || kind === 'equity' || kind === 'distribution';
    return equity && (l.date < input.config.periodStart || kind === 'retained_earnings');
  });
  return { ids: hits.map((h) => h.lineId) };
}

function breakFinding(re: RetainedEarningsInput, expected: number, breakCents: number, ids: readonly string[]): ForensicFinding {
  return makeFinding({
    findingId: findingId('RE', 1),
    family: 'RETAINED_EARNINGS',
    badge: 'CPA_EXCEPTION',
    title: 'Retained earnings rollforward break',
    detail:
      'Expected beginning RE ' + formatCents(expected) +
      ' vs observed ' + formatCents(re.currentBeginningRetainedEarningsCents) +
      ' (break ' + formatCents(breakCents) + '). Prior closed year may have been edited.',
    amountCents: breakCents,
    accountCode: '3200',
    accountName: 'Retained Earnings',
    supportingLineIds: ids,
    auditNotes: ['PBC: provide prior-year closing entries and any post-close edits'],
  });
}

function breakAje(input: ForensicScanInput, breakCents: number, ids: readonly string[]): ProposedForensicAje {
  const abs = Math.abs(breakCents);
  const debitRe = breakCents > 0;
  return draftProposedAje({
    detector: 'RE_PRIOR_PERIOD',
    workpaperRef: 'WP-RE-01',
    entryDate: input.config.asOfDate,
    description: 'Proposed prior-period adjustment to restore RE rollforward',
    pairs: [{
      debitCode: debitRe ? '3200' : '3900',
      debitName: debitRe ? 'Retained Earnings' : 'Prior Period Adjustment Clearing',
      creditCode: debitRe ? '3900' : '3200',
      creditName: debitRe ? 'Prior Period Adjustment Clearing' : 'Retained Earnings',
      amountCents: abs,
      memo: 'PPA for RE break ' + formatCents(breakCents),
    }],
    supportingLineIds: ids,
    auditNotes: ['Proposed PPA; never auto-posted'],
  });
}

function priorReturnFinding(input: ForensicScanInput, books: number): ForensicFinding | null {
  const extAmt = input.priorReturn?.endingRetainedEarningsCents ?? null;
  if (extAmt === null) return null;
  const ext = classifyExternalVariance(books - extAmt, input.config.roundingToleranceCents, 'Prior-return retained earnings');
  if (ext.badge === 'TIED') return null;
  return makeFinding({
    findingId: findingId('RE', 2),
    family: 'RETAINED_EARNINGS',
    badge: ext.badge,
    title: 'Prior-return RE tie-out',
    detail: ext.auditNote,
    amountCents: ext.varianceCents,
    accountCode: '3200',
    accountName: 'Retained Earnings',
    supportingLineIds: [],
    auditNotes: [ext.auditNote],
  });
}

function resultBadge(internalTied: boolean, findings: readonly ForensicFinding[]): ReRollforwardResult['badge'] {
  if (!internalTied || findings.some((f) => f.badge === 'CPA_EXCEPTION')) return 'CPA_EXCEPTION';
  if (findings.some((f) => f.badge === 'ROUNDING_VARIANCE')) return 'ROUNDING_VARIANCE';
  return 'TIED';
}

/** Detect RE rollforward breaks, hunt equity entries, and draft a proposed PPA. */
export function detectRetainedEarningsBreak(input: ForensicScanInput): {
  readonly result: ReRollforwardResult;
  readonly findings: readonly ForensicFinding[];
  readonly proposedAjes: readonly ProposedForensicAje[];
} {
  const re = input.retainedEarnings ?? deriveRe(input);
  const expected = re.priorEndingRetainedEarningsCents + re.priorNetIncomeCents - re.distributionsCents;
  const breakCents = re.currentBeginningRetainedEarningsCents - expected;
  const internal = classifyInternalVariance(breakCents, 'RE rollforward');
  const findings: ForensicFinding[] = [];
  const ajes: ProposedForensicAje[] = [];
  if (internal.badge !== 'TIED') {
    const hunt = huntPriorEquity(input);
    findings.push(breakFinding(re, expected, breakCents, hunt.ids));
    ajes.push(breakAje(input, breakCents, hunt.ids));
  }
  const prior = priorReturnFinding(input, re.priorEndingRetainedEarningsCents);
  if (prior !== null) findings.push(prior);
  return {
    result: {
      priorEndingRetainedEarningsCents: re.priorEndingRetainedEarningsCents,
      priorNetIncomeCents: re.priorNetIncomeCents,
      distributionsCents: re.distributionsCents,
      expectedBeginningCents: expected,
      currentBeginningRetainedEarningsCents: re.currentBeginningRetainedEarningsCents,
      breakCents,
      badge: resultBadge(internal.badge === 'TIED', findings),
    },
    findings,
    proposedAjes: ajes,
  };
}
