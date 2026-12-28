/**
 * Balanced proposed AJE construction. Auto-drafts always start as `proposed`.
 */
import { createHash } from 'node:crypto';
import { fail, sumCents } from '../../core/index.ts';
import type { AccountingAjeLine } from '../wip.ts';
import type { ProposedForensicAje } from './types.ts';

const IDEMPOTENCY_HEX_LEN = 16;

/** Debit/credit pair used to assemble a balanced proposed AJE. */
export interface AjePairSpec {
  readonly debitCode: string;
  readonly debitName: string;
  readonly creditCode: string;
  readonly creditName: string;
  readonly amountCents: number;
  readonly memo: string;
}

/** Metadata for a proposed forensic AJE. */
export interface ProposedAjeSpec {
  readonly detector: string;
  readonly workpaperRef: string;
  readonly entryDate: string;
  readonly description: string;
  readonly pairs: readonly AjePairSpec[];
  readonly supportingLineIds: readonly string[];
  readonly auditNotes: readonly string[];
}

function pushPair(lines: AccountingAjeLine[], pair: AjePairSpec): void {
  if (pair.amountCents <= 0) return;
  lines.push({
    accountCode: pair.debitCode,
    accountName: pair.debitName,
    debitCents: pair.amountCents,
    creditCents: 0,
    memo: pair.memo,
  });
  lines.push({
    accountCode: pair.creditCode,
    accountName: pair.creditName,
    debitCents: 0,
    creditCents: pair.amountCents,
    memo: pair.memo,
  });
}

/** Fail closed unless AJE debits equal credits at exact $0.00. */
export function assertAjeBalanced(lines: readonly AccountingAjeLine[]): { debit: number; credit: number } {
  const debit = sumCents(lines.map((l) => l.debitCents));
  const credit = sumCents(lines.map((l) => l.creditCents));
  if (debit !== credit) fail('AJE_UNBALANCED', 'AJE debits ' + String(debit) + ' != credits ' + String(credit));
  if (debit === 0) fail('AJE_UNBALANCED', 'AJE has zero total');
  return { debit, credit };
}

function ajeIdFor(spec: ProposedAjeSpec, lines: readonly AccountingAjeLine[]): string {
  const digest = createHash('sha256')
    .update(JSON.stringify({ detector: spec.detector, date: spec.entryDate, lines }), 'utf8')
    .digest('hex')
    .slice(0, IDEMPOTENCY_HEX_LEN);
  return 'aje-forensic-' + digest;
}

/** Draft a balanced proposed AJE. Never auto-posts. */
export function draftProposedAje(spec: ProposedAjeSpec): ProposedForensicAje {
  const lines: AccountingAjeLine[] = [];
  for (const pair of spec.pairs) pushPair(lines, pair);
  const totals = assertAjeBalanced(lines);
  return {
    ajeId: ajeIdFor(spec, lines),
    status: 'proposed',
    detector: spec.detector,
    workpaperRef: spec.workpaperRef,
    entryDate: spec.entryDate,
    description: spec.description,
    lines,
    totalDebitCents: totals.debit,
    totalCreditCents: totals.credit,
    supportingLineIds: spec.supportingLineIds,
    auditNotes: spec.auditNotes,
  };
}
