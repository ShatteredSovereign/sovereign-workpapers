/**
 * Flexible Trial Balance row mapping for sovereign-accounting and ERP aliases.
 */
import { assertNonEmptyText, assertSafeId, fail, neutralizeCsvCell } from '../core/index.ts';
import type { TrialBalanceAccount } from './tick-types.ts';
import { csvFieldToCents, jsonFieldToCents } from './tb-import-money.ts';

const CODE_KEYS: readonly string[] = ['accountcode', 'code', 'account', 'acct', 'accountnumber', 'acctno', 'number'];
const NAME_KEYS: readonly string[] = ['accountname', 'name', 'description', 'acctname', 'title'];
const DEBIT_CENTS_KEYS: readonly string[] = ['debitcents', 'dr'];
const CREDIT_CENTS_KEYS: readonly string[] = ['creditcents', 'cr'];
const DEBIT_KEYS: readonly string[] = ['debit', 'debits'];
const CREDIT_KEYS: readonly string[] = ['credit', 'credits'];
const BALANCE_CENTS_KEYS: readonly string[] = ['balancecents'];
const BALANCE_KEYS: readonly string[] = ['balance', 'signedbalance', 'amount'];

/** Normalize a header or JSON key for alias matching. */
export function normalizeTbKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function lookup(rec: Readonly<Record<string, unknown>>, keys: readonly string[]): { key: string; value: unknown } | undefined {
  const map = new Map<string, { key: string; value: unknown }>();
  for (const [key, value] of Object.entries(rec)) map.set(normalizeTbKey(key), { key, value });
  for (const alias of keys) {
    const hit = map.get(alias);
    if (hit !== undefined && hit.value !== undefined && hit.value !== null && hit.value !== '') return hit;
  }
  return undefined;
}

function textField(rec: Readonly<Record<string, unknown>>, keys: readonly string[], label: string): string {
  const hit = lookup(rec, keys);
  if (hit === undefined) fail('INVALID_INPUT', 'Trial Balance row missing ' + label);
  const raw = typeof hit.value === 'number' ? String(hit.value) : hit.value;
  if (typeof raw !== 'string') fail('INVALID_INPUT', 'Trial Balance ' + label + ' must be text');
  return raw.trim();
}

function optionalMoney(
  rec: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  csv: boolean,
): number | undefined {
  const hit = lookup(rec, keys);
  if (hit === undefined) return undefined;
  if (csv) return csvFieldToCents(String(hit.value), hit.key);
  return jsonFieldToCents(hit.value, hit.key);
}

function balanceFromSides(debit: number | undefined, credit: number | undefined): number | undefined {
  if (debit === undefined && credit === undefined) return undefined;
  return (debit ?? 0) - (credit ?? 0);
}

function resolveBalance(rec: Readonly<Record<string, unknown>>, csv: boolean): number {
  const debitCents = optionalMoney(rec, DEBIT_CENTS_KEYS, csv);
  const creditCents = optionalMoney(rec, CREDIT_CENTS_KEYS, csv);
  const fromCents = balanceFromSides(debitCents, creditCents);
  if (fromCents !== undefined) return fromCents;
  const fromDollars = balanceFromSides(optionalMoney(rec, DEBIT_KEYS, csv), optionalMoney(rec, CREDIT_KEYS, csv));
  if (fromDollars !== undefined) return fromDollars;
  const balanceCents = optionalMoney(rec, BALANCE_CENTS_KEYS, csv);
  if (balanceCents !== undefined) return balanceCents;
  const balance = optionalMoney(rec, BALANCE_KEYS, csv);
  if (balance !== undefined) return balance;
  fail('INVALID_INPUT', 'Trial Balance row missing debit/credit or balance');
}

/** Map one untrusted TB object onto the canonical integer-cent account shape. */
export function mapTrialBalanceRow(raw: unknown, csv: boolean): TrialBalanceAccount {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('INVALID_INPUT', 'Each TB account must be an object');
  }
  const rec = raw as Record<string, unknown>;
  const accountCode = assertSafeId(textField(rec, CODE_KEYS, 'account code'), 'accountCode');
  const nameRaw = lookup(rec, NAME_KEYS);
  const accountName = neutralizeCsvCell(
    assertNonEmptyText(nameRaw === undefined ? accountCode : textField(rec, NAME_KEYS, 'account name'), 'accountName'),
  );
  return { accountCode, accountName, balanceCents: resolveBalance(rec, csv) };
}
