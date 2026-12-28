/**
 * Integer-cent helpers for general-ledger lines and trial-balance maps.
 */
import { assertCents, sumCents } from '../../core/index.ts';
import type { TrialBalanceAccount } from '../tick-types.ts';
import type { ForensicGlLine } from './types.ts';

/** Signed GL amount: debit positive, credit negative. */
export function glSignedCents(line: ForensicGlLine): number {
  return assertCents(line.debitCents, 'debitCents') - assertCents(line.creditCents, 'creditCents');
}

/** Absolute posting magnitude. */
export function glAbsCents(line: ForensicGlLine): number {
  return Math.abs(glSignedCents(line));
}

/** Build a code-to-account map from a trial balance. */
export function tbMap(accounts: readonly TrialBalanceAccount[]): Map<string, TrialBalanceAccount> {
  const map = new Map<string, TrialBalanceAccount>();
  for (const acc of accounts) map.set(acc.accountCode, acc);
  return map;
}

/** Sum TB balances whose classifier predicate matches. */
export function sumTbWhere(
  accounts: readonly TrialBalanceAccount[],
  pred: (acc: TrialBalanceAccount) => boolean,
): number {
  return sumCents(accounts.filter(pred).map((a) => a.balanceCents));
}

/** Sum signed GL activity for matching lines. */
export function sumGlWhere(lines: readonly ForensicGlLine[], pred: (line: ForensicGlLine) => boolean): number {
  return sumCents(lines.filter(pred).map(glSignedCents));
}

/** Convert a credit-normal TB balance to a positive equity/liability amount. */
export function creditNormalPositive(balanceCents: number): number {
  return -assertCents(balanceCents, 'balanceCents');
}

const MS_PER_DAY = 86_400_000;

/** Days between two ISO dates (asOf - earlier), using UTC midnight. */
export function daysBetween(earlier: string, later: string): number {
  const a = Date.parse(earlier + 'T00:00:00Z');
  const b = Date.parse(later + 'T00:00:00Z');
  return Math.trunc((b - a) / MS_PER_DAY);
}
