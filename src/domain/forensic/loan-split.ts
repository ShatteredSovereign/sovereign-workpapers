/**
 * Detect loan payments posted entirely to Interest Expense or Loan Payable with zero split.
 */
import { formatCents } from '../../core/index.ts';
import { classifyAccount } from './account-class.ts';
import { findingId, makeFinding } from './findings.ts';
import type { ForensicFinding, ForensicGlLine, ForensicScanInput, PbcQuestion } from './types.ts';

function txnGroups(gl: readonly ForensicGlLine[]): Map<string, ForensicGlLine[]> {
  const map = new Map<string, ForensicGlLine[]>();
  for (const line of gl) {
    const list = map.get(line.txnId);
    if (list === undefined) map.set(line.txnId, [line]);
    else list.push(line);
  }
  return map;
}

function sumDebit(lines: readonly ForensicGlLine[], kind: 'interest_expense' | 'loan'): number {
  return lines
    .filter((l) => classifyAccount(l.accountCode, l.accountName) === kind)
    .reduce((s, l) => s + l.debitCents, 0);
}

function cashOutCents(lines: readonly ForensicGlLine[]): number {
  return lines
    .filter((l) => classifyAccount(l.accountCode, l.accountName) === 'cash')
    .reduce((s, l) => s + l.creditCents, 0);
}

function looksLikeLoan(lines: readonly ForensicGlLine[]): boolean {
  const text = lines.map((l) => l.memo + ' ' + l.vendor + ' ' + l.accountName).join(' ').toLowerCase();
  if (text.includes('loan') || text.includes('note pmt') || text.includes('mortgage')) return true;
  return lines.some((l) => {
    const kind = classifyAccount(l.accountCode, l.accountName);
    return kind === 'loan' || kind === 'interest_expense';
  });
}

function splitFinding(txnId: string, hit: ForensicGlLine, cashOut: number, n: number): ForensicFinding {
  return makeFinding({
    findingId: findingId('LN', n),
    family: 'LOAN_ABNORMAL',
    badge: 'CPA_EXCEPTION',
    title: 'Loan payment missing principal/interest split',
    detail: 'Txn ' + txnId + ' posted ' + formatCents(cashOut) + ' entirely to ' + hit.accountName,
    amountCents: cashOut,
    accountCode: hit.accountCode,
    accountName: hit.accountName,
    supportingLineIds: [],
    auditNotes: ['Obtain amortization schedule and split principal vs interest'],
  });
}

function splitPbc(hit: ForensicGlLine, cashOut: number, n: number): PbcQuestion {
  return {
    questionId: 'PBC-LN-' + String(n).padStart(3, '0'),
    accountCode: hit.accountCode,
    accountName: hit.accountName,
    date: hit.date,
    vendorOrMemo: (hit.vendor + ' ' + hit.memo).trim(),
    amountCents: cashOut,
    yoyDeltaCents: 0,
    prompt: 'Please provide the lender amortization schedule for the ' + formatCents(cashOut) + ' payment on ' + hit.date + ' and confirm principal vs interest.',
  };
}

function pickHit(lines: readonly ForensicGlLine[]): ForensicGlLine | undefined {
  return lines.find((l) => classifyAccount(l.accountCode, l.accountName) === 'interest_expense')
    ?? lines.find((l) => classifyAccount(l.accountCode, l.accountName) === 'loan')
    ?? lines[0];
}

function isUnsplit(cashOut: number, intAmt: number, loanAmt: number): boolean {
  return (intAmt === cashOut && loanAmt === 0) || (loanAmt === cashOut && intAmt === 0);
}

function evaluateTxn(txnId: string, lines: readonly ForensicGlLine[], n: number): { finding: ForensicFinding; question: PbcQuestion } | null {
  const cashOut = cashOutCents(lines);
  if (cashOut <= 0 || !looksLikeLoan(lines)) return null;
  if (!isUnsplit(cashOut, sumDebit(lines, 'interest_expense'), sumDebit(lines, 'loan'))) return null;
  const hit = pickHit(lines);
  if (hit === undefined) return null;
  const finding = { ...splitFinding(txnId, hit, cashOut, n), supportingLineIds: lines.map((l) => l.lineId) };
  return { finding, question: splitPbc(hit, cashOut, n) };
}

/** Flag loan payments with a missing principal/interest split. */
export function detectLoanSplitMismatches(input: ForensicScanInput): {
  readonly findings: readonly ForensicFinding[];
  readonly pbcQuestions: readonly PbcQuestion[];
} {
  const findings: ForensicFinding[] = [];
  const questions: PbcQuestion[] = [];
  for (const [txnId, lines] of txnGroups(input.gl)) {
    const hit = evaluateTxn(txnId, lines, findings.length + 1);
    if (hit === null) continue;
    findings.push(hit.finding);
    questions.push(hit.question);
  }
  return { findings, pbcQuestions: questions };
}
