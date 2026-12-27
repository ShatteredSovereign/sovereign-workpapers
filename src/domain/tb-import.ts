/**
 * Import a Trial Balance from native workpapers JSON, sovereign-accounting JSON
 * envelopes, tax-handoff contracts, or standard TB CSV with exact integer cents.
 */
import { fail, parseJsonSafe, readBoundedUtf8 } from '../core/index.ts';
import { parseTrialBalanceCsvRows } from './tb-import-csv.ts';
import { extractTrialBalanceRows } from './tb-import-json.ts';
import { mapTrialBalanceRow } from './tb-import-row.ts';
import type { TrialBalanceAccount } from './tick-types.ts';
import { assertTrialBalanceAccounts, assertTrialBalanceBalanced } from './trial-balance.ts';

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

function looksLikeJson(raw: string): boolean {
  return raw.startsWith('{') || raw.startsWith('[');
}

function mapRows(rows: readonly unknown[], csv: boolean): TrialBalanceAccount[] {
  return rows.map((row) => mapTrialBalanceRow(row, csv));
}

function importJson(raw: string): TrialBalanceAccount[] {
  return mapRows(extractTrialBalanceRows(parseJsonSafe(raw)), false);
}

function importCsv(raw: string): TrialBalanceAccount[] {
  return mapRows(parseTrialBalanceCsvRows(raw), true);
}

/** Parse untrusted TB JSON or CSV text into balanced integer-cent accounts. */
export function importTrialBalanceText(raw: string): TrialBalanceAccount[] {
  const text = stripBom(raw).trim();
  if (text.length === 0) fail('INVALID_INPUT', 'Trial Balance file is empty');
  const accounts = looksLikeJson(text) ? importJson(text) : importCsv(text);
  assertTrialBalanceAccounts(accounts);
  assertTrialBalanceBalanced(accounts);
  return accounts;
}

/** Read a TB JSON or CSV file from disk and import it fail-closed. */
export function importTrialBalanceFile(path: string): TrialBalanceAccount[] {
  return importTrialBalanceText(readBoundedUtf8(path));
}
