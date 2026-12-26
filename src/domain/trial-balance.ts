/**
 * Fail-closed Trial Balance guards: integer-cent debit/credit equality and
 * unmapped-account detection (AU-C 230 / AU-C 450).
 */
import { assertCents, assertSafeId, fail } from '../core/index.ts';

/** Minimal TB account shape used by balance and unmapped-account guards. */
export interface TrialBalanceLike {
  readonly accountCode: string;
  readonly accountName: string;
  readonly balanceCents: number;
}

/** Debit/credit totals for a Trial Balance in integer cents. */
export interface TrialBalanceTotals {
  readonly debitCents: number;
  readonly creditCents: number;
  readonly balanced: boolean;
}

function accountSides(balanceCents: number): { debit: number; credit: number } {
  if (balanceCents >= 0) return { debit: balanceCents, credit: 0 };
  return { debit: 0, credit: -balanceCents };
}

/** Sum TB debit and credit sides. Positive balances are debits; negative balances are credits. */
export function summarizeTrialBalance(accounts: readonly TrialBalanceLike[]): TrialBalanceTotals {
  let debitCents = 0;
  let creditCents = 0;
  for (const acc of accounts) {
    const bal = assertCents(acc.balanceCents, 'balanceCents');
    const sides = accountSides(bal);
    debitCents += sides.debit;
    creditCents += sides.credit;
    if (!Number.isSafeInteger(debitCents) || !Number.isSafeInteger(creditCents)) {
      fail('INVALID_MONEY', 'Trial Balance totals exceed safe integer range');
    }
  }
  return { debitCents, creditCents, balanced: debitCents === creditCents };
}

/** Fail closed unless TB total debits equal total credits in integer cents. */
export function assertTrialBalanceBalanced(accounts: readonly TrialBalanceLike[]): TrialBalanceTotals {
  const totals = summarizeTrialBalance(accounts);
  if (!totals.balanced) {
    fail(
      'TB_UNBALANCED',
      'Trial Balance debits ' + String(totals.debitCents) + ' != credits ' + String(totals.creditCents),
    );
  }
  return totals;
}

/** Return TB account codes that are absent from the mapped schedule/lead-sheet set. */
export function detectUnmappedTbAccounts(
  accounts: readonly TrialBalanceLike[],
  mappedCodes: ReadonlySet<string>,
): readonly string[] {
  const unmapped: string[] = [];
  for (const acc of accounts) {
    const code = assertSafeId(acc.accountCode, 'accountCode');
    if (!mappedCodes.has(code)) unmapped.push(code);
  }
  return unmapped;
}

/** Fail closed when any non-zero TB account is missing from the mapped set. */
export function assertMappedNonZeroAccounts(
  accounts: readonly TrialBalanceLike[],
  mappedCodes: ReadonlySet<string>,
): void {
  const unmapped = detectUnmappedTbAccounts(accounts, mappedCodes).filter((code) => {
    const acc = accounts.find((row) => row.accountCode === code);
    return acc !== undefined && acc.balanceCents !== 0;
  });
  if (unmapped.length > 0) {
    fail('UNMAPPED_ACCOUNTS', 'Unmapped non-zero Trial Balance accounts: ' + unmapped.join(','));
  }
}

function asTbAccount(raw: unknown): TrialBalanceLike {
  if (raw === null || typeof raw !== 'object') fail('INVALID_INPUT', 'Each TB account must be an object');
  const rec = raw as Record<string, unknown>;
  const accountCode = typeof rec['accountCode'] === 'string' ? rec['accountCode'] : '';
  const accountName = typeof rec['accountName'] === 'string' ? rec['accountName'] : '';
  const balanceCents = typeof rec['balanceCents'] === 'number' ? rec['balanceCents'] : Number.NaN;
  return { accountCode, accountName, balanceCents };
}

/** Fail closed when the same account code appears more than once. */
export function assertUniqueAccountCodes(
  codes: readonly string[],
  label = 'account',
): void {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const raw of codes) {
    const code = assertSafeId(raw, 'accountCode');
    if (seen.has(code)) duplicates.push(code);
    else seen.add(code);
  }
  if (duplicates.length > 0) {
    fail('DUPLICATE_MAPPING', 'Duplicate ' + label + ' rows: ' + [...new Set(duplicates)].join(','));
  }
}

/** Fail closed when a Trial Balance repeats an account code. */
export function assertUniqueTrialBalanceAccounts(accounts: readonly TrialBalanceLike[]): void {
  if (!Array.isArray(accounts)) fail('INVALID_INPUT', 'Trial Balance must be an array');
  assertUniqueAccountCodes(accounts.map((acc) => asTbAccount(acc).accountCode), 'Trial Balance account');
}

/** Validate TB account identity fields used at ingest boundaries. */
export function assertTrialBalanceAccounts(accounts: readonly TrialBalanceLike[]): void {
  if (!Array.isArray(accounts)) fail('INVALID_INPUT', 'Trial Balance must be an array');
  for (const raw of accounts) {
    const acc = asTbAccount(raw);
    assertSafeId(acc.accountCode, 'accountCode');
    assertCents(acc.balanceCents, 'balanceCents');
  }
  assertUniqueTrialBalanceAccounts(accounts);
}
