/**
 * Abnormal balances, owner draws buried in OpEx, and stale payroll liabilities.
 */
import { formatCents } from '../../core/index.ts';
import type { TrialBalanceAccount } from '../tick-types.ts';
import { classifyAccount, isExpenseLike, normalBalance } from './account-class.ts';
import { findingId, makeFinding } from './findings.ts';
import { daysBetween } from './gl-math.ts';
import { detectLoanSplitMismatches } from './loan-split.ts';
import type { ForensicFinding, ForensicGlLine, ForensicScanInput, PbcQuestion } from './types.ts';

const DRAW_NEEDLES: readonly string[] = [
  'owner draw', 'shareholder', 'member draw', 'personal', 'atm withdrawal', 'owner personal', 'distribution',
];

function isAbnormal(acc: TrialBalanceAccount): boolean {
  if (acc.balanceCents === 0) return false;
  const normal = normalBalance(classifyAccount(acc.accountCode, acc.accountName));
  return (normal === 'debit' && acc.balanceCents < 0) || (normal === 'credit' && acc.balanceCents > 0);
}

function abnormalFindings(tb: readonly TrialBalanceAccount[]): ForensicFinding[] {
  const findings: ForensicFinding[] = [];
  for (const acc of tb) {
    if (!isAbnormal(acc)) continue;
    const normal = normalBalance(classifyAccount(acc.accountCode, acc.accountName));
    findings.push(makeFinding({
      findingId: findingId('ABN', findings.length + 1),
      family: 'LOAN_ABNORMAL',
      badge: 'CPA_EXCEPTION',
      title: 'Abnormal balance for normal-' + normal + ' account',
      detail: acc.accountName + ' balance ' + formatCents(acc.balanceCents) + ' is opposite its normal side.',
      amountCents: acc.balanceCents,
      accountCode: acc.accountCode,
      accountName: acc.accountName,
      supportingLineIds: [],
      auditNotes: ['Investigate sign flip, misposting, or required reclass'],
    }));
  }
  return findings;
}

function isOwnerDraw(line: ForensicGlLine): boolean {
  if (!isExpenseLike(classifyAccount(line.accountCode, line.accountName)) || line.debitCents <= 0) return false;
  const text = (line.memo + ' ' + line.vendor).toLowerCase();
  return DRAW_NEEDLES.some((needle) => text.includes(needle));
}

function ownerDrawFindings(input: ForensicScanInput): { findings: ForensicFinding[]; questions: PbcQuestion[] } {
  const findings: ForensicFinding[] = [];
  const questions: PbcQuestion[] = [];
  for (const line of input.gl) {
    if (!isOwnerDraw(line)) continue;
    const n = findings.length + 1;
    findings.push(makeFinding({
      findingId: findingId('DRW', n),
      family: 'LOAN_ABNORMAL',
      badge: 'PBC_INQUIRY',
      title: 'Possible owner draw buried in operating expense',
      detail: line.accountName + ' ' + formatCents(line.debitCents) + ' memo/vendor suggests owner/personal spend.',
      amountCents: line.debitCents,
      accountCode: line.accountCode,
      accountName: line.accountName,
      supportingLineIds: [line.lineId],
      auditNotes: ['Confirm whether amount should reclass to distributions/draws'],
    }));
    questions.push({
      questionId: 'PBC-DRW-' + String(n).padStart(3, '0'),
      accountCode: line.accountCode,
      accountName: line.accountName,
      date: line.date,
      vendorOrMemo: (line.vendor + ' ' + line.memo).trim(),
      amountCents: line.debitCents,
      yoyDeltaCents: 0,
      prompt: 'Please confirm whether ' + formatCents(line.debitCents) + ' on ' + line.date + ' posted to ' + line.accountName + ' is a business expense or an owner draw.',
    });
  }
  return { findings, questions };
}

function payrollIsStale(input: ForensicScanInput, accountCode: string): boolean {
  const activity = input.gl.filter((l) => l.accountCode === accountCode);
  const latest = activity.map((l) => l.date).sort().at(-1);
  return latest === undefined || daysBetween(latest, input.config.asOfDate) > input.config.stalePayrollDays;
}

function stalePayrollFindings(input: ForensicScanInput): ForensicFinding[] {
  const findings: ForensicFinding[] = [];
  for (const acc of input.currentTb) {
    if (classifyAccount(acc.accountCode, acc.accountName) !== 'payroll_liability' || acc.balanceCents === 0) continue;
    if (!payrollIsStale(input, acc.accountCode)) continue;
    findings.push(makeFinding({
      findingId: findingId('PAY', findings.length + 1),
      family: 'LOAN_ABNORMAL',
      badge: 'CPA_EXCEPTION',
      title: 'Stale or uncleared payroll liability',
      detail: acc.accountName + ' balance ' + formatCents(acc.balanceCents) + ' has no recent clearing activity.',
      amountCents: acc.balanceCents,
      accountCode: acc.accountCode,
      accountName: acc.accountName,
      supportingLineIds: input.gl.filter((l) => l.accountCode === acc.accountCode).map((l) => l.lineId),
      auditNotes: ['Agree payroll liability to Form 941 / state returns and subsequent clearing'],
    }));
  }
  return findings;
}

/** Run loan, abnormal-balance, owner-draw, and stale-payroll detectors. */
export function runLoanAbnormalDetectors(input: ForensicScanInput): {
  readonly findings: readonly ForensicFinding[];
  readonly pbcQuestions: readonly PbcQuestion[];
} {
  const loans = detectLoanSplitMismatches(input);
  const draws = ownerDrawFindings(input);
  return {
    findings: [...loans.findings, ...abnormalFindings(input.currentTb), ...draws.findings, ...stalePayrollFindings(input)],
    pbcQuestions: [...loans.pbcQuestions, ...draws.questions],
  };
}
