/**
 * YoY analytical procedures: dollar and percent deltas, new/disappeared accounts,
 * and single-transaction expense hits above de minimis capitalization thresholds.
 */
import { formatCents } from '../../core/index.ts';
import type { TrialBalanceAccount } from '../tick-types.ts';
import { classifyAccount, isExpenseLike, isProfitAndLoss } from './account-class.ts';
import { findingId, makeFinding } from './findings.ts';
import { tbMap } from './gl-math.ts';
import { formatBpsAsPercent, yoyDeltaBps } from './percent.ts';
import { absCents } from './tie-out.ts';
import type { ForensicFinding, ForensicGlLine, ForensicScanInput, PbcQuestion, YoyLine } from './types.ts';

function statementOf(acc: TrialBalanceAccount): 'BS' | 'PL' {
  return isProfitAndLoss(classifyAccount(acc.accountCode, acc.accountName)) ? 'PL' : 'BS';
}

function exceedsThresholds(deltaCents: number, deltaBps: number | null, input: ForensicScanInput): boolean {
  if (absCents(deltaCents) < input.config.minDollarVarianceCents) return false;
  if (deltaBps === null) return true;
  return absCents(deltaBps) >= input.config.minPercentVarianceBps;
}

function unionCodes(input: ForensicScanInput): string[] {
  const codes = new Set<string>();
  for (const a of input.currentTb) codes.add(a.accountCode);
  for (const a of input.priorTb) codes.add(a.accountCode);
  return [...codes].sort((a, b) => a.localeCompare(b));
}

function presenceFlag(currentCents: number, priorCents: number): YoyLine['flag'] | undefined {
  if (priorCents === 0 && currentCents !== 0) return 'NEW';
  if (currentCents === 0 && priorCents !== 0) return 'DISAPPEARED';
  return undefined;
}

function accountNameOf(code: string, current: TrialBalanceAccount | undefined, prior: TrialBalanceAccount | undefined): string {
  return current?.accountName ?? prior?.accountName ?? code;
}

function resolveFlag(currentCents: number, priorCents: number, deltaCents: number, input: ForensicScanInput): YoyLine['flag'] {
  const presence = presenceFlag(currentCents, priorCents);
  if (presence !== undefined) return presence;
  const deltaBps = yoyDeltaBps(deltaCents, priorCents);
  return exceedsThresholds(deltaCents, deltaBps, input) ? 'VARIANCE' : 'NONE';
}

function buildYoyLine(
  code: string,
  current: TrialBalanceAccount | undefined,
  prior: TrialBalanceAccount | undefined,
  input: ForensicScanInput,
): YoyLine {
  const currentCents = current?.balanceCents ?? 0;
  const priorCents = prior?.balanceCents ?? 0;
  const deltaCents = currentCents - priorCents;
  const deltaBps = yoyDeltaBps(deltaCents, priorCents);
  const name = accountNameOf(code, current, prior);
  const sample = current ?? prior ?? { accountCode: code, accountName: name, balanceCents: 0 };
  return {
    accountCode: code,
    accountName: name,
    statement: statementOf(sample),
    currentCents,
    priorCents,
    deltaCents,
    deltaBps,
    flag: resolveFlag(currentCents, priorCents, deltaCents, input),
  };
}

function yoyFinding(line: YoyLine, index: number): ForensicFinding {
  const pct = line.deltaBps === null ? 'n/a' : formatBpsAsPercent(line.deltaBps);
  return makeFinding({
    findingId: findingId('YOY', index),
    family: 'YOY_ANALYTICS',
    badge: line.flag === 'VARIANCE' ? 'PBC_INQUIRY' : 'INFO',
    title: 'YoY ' + line.flag.toLowerCase() + ' account ' + line.accountCode,
    detail: line.accountName + ' delta ' + formatCents(line.deltaCents) + ' (' + pct + ')',
    amountCents: line.deltaCents,
    accountCode: line.accountCode,
    accountName: line.accountName,
    supportingLineIds: [],
    auditNotes: ['Analytical procedure vs prior-year trial balance'],
  });
}

function yoyPbc(line: YoyLine, index: number): PbcQuestion {
  const pct = line.deltaBps === null ? 'n/a' : formatBpsAsPercent(line.deltaBps);
  return {
    questionId: 'PBC-YOY-' + String(index).padStart(3, '0'),
    accountCode: line.accountCode,
    accountName: line.accountName,
    date: '',
    vendorOrMemo: '',
    amountCents: line.currentCents,
    yoyDeltaCents: line.deltaCents,
    prompt:
      'Please explain the year-over-year change in ' + line.accountCode + ' ' + line.accountName +
      ' of ' + formatCents(line.deltaCents) + ' (' + pct + '). Provide supporting invoices, contracts, or rollforwards as applicable.',
  };
}

function capFinding(line: ForensicGlLine, n: number, floor: number): ForensicFinding {
  return makeFinding({
    findingId: findingId('CAP', n),
    family: 'YOY_ANALYTICS',
    badge: 'PBC_INQUIRY',
    title: 'Single-transaction expense above de minimis',
    detail: line.accountName + ' ' + formatCents(line.debitCents) + ' on ' + line.date,
    amountCents: line.debitCents,
    accountCode: line.accountCode,
    accountName: line.accountName,
    supportingLineIds: [line.lineId],
    auditNotes: ['Capitalization review threshold ' + formatCents(floor)],
  });
}

function capPbc(line: ForensicGlLine, n: number): PbcQuestion {
  return {
    questionId: 'PBC-CAP-' + String(n).padStart(3, '0'),
    accountCode: line.accountCode,
    accountName: line.accountName,
    date: line.date,
    vendorOrMemo: (line.vendor + ' ' + line.memo).trim(),
    amountCents: line.debitCents,
    yoyDeltaCents: 0,
    prompt:
      'Please provide the invoice and business purpose for ' + formatCents(line.debitCents) +
      ' posted to ' + line.accountCode + ' ' + line.accountName + ' on ' + line.date +
      '. Confirm whether this item should be capitalized.',
  };
}

function expenseHitFindings(input: ForensicScanInput): { findings: ForensicFinding[]; questions: PbcQuestion[] } {
  const findings: ForensicFinding[] = [];
  const questions: PbcQuestion[] = [];
  const floor = input.config.deMinimisCapitalizationCents;
  for (const line of input.gl) {
    const kind = classifyAccount(line.accountCode, line.accountName);
    if (!isExpenseLike(kind) || line.debitCents < floor) continue;
    findings.push(capFinding(line, findings.length + 1, floor));
    questions.push(capPbc(line, questions.length + 1));
  }
  return { findings, questions };
}

/** Run YoY analytics and emit findings plus PBC questions. */
export function runYoyAnalytics(input: ForensicScanInput): {
  readonly yoyLines: readonly YoyLine[];
  readonly findings: readonly ForensicFinding[];
  readonly pbcQuestions: readonly PbcQuestion[];
} {
  const current = tbMap(input.currentTb);
  const prior = tbMap(input.priorTb);
  const yoyLines = unionCodes(input).map((code) => buildYoyLine(code, current.get(code), prior.get(code), input));
  const findings: ForensicFinding[] = [];
  const questions: PbcQuestion[] = [];
  for (const line of yoyLines) {
    if (line.flag === 'NONE') continue;
    findings.push(yoyFinding(line, findings.length + 1));
    questions.push(yoyPbc(line, questions.length + 1));
  }
  const hits = expenseHitFindings(input);
  return { yoyLines, findings: [...findings, ...hits.findings], pbcQuestions: [...questions, ...hits.questions] };
}
