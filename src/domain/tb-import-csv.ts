/**
 * Parse Trial Balance CSV exports, including sovereign-accounting generic TB CSV
 * and standard account_code/account_name/debit/credit files.
 */
import { fail, parseRfc4180 } from '../core/index.ts';
import { normalizeTbKey } from './tb-import-row.ts';

const CODE_HEADERS: ReadonlySet<string> = new Set([
  'accountcode', 'code', 'account', 'acct', 'accountnumber', 'acctno', 'number',
]);

function headerIndex(headers: readonly string[]): boolean {
  return headers.some((h) => CODE_HEADERS.has(normalizeTbKey(h)));
}

function rowIsEmpty(cells: readonly string[]): boolean {
  return cells.every((cell) => cell.trim() === '');
}

function recordFromRow(headers: readonly string[], cells: readonly string[]): Record<string, unknown> {
  const rec: Record<string, unknown> = {};
  for (let i = 0; i < headers.length; i++) {
    const key = headers[i];
    if (key !== undefined && key.trim() !== '') rec[key] = cells[i] ?? '';
  }
  return rec;
}

/** Parse TB CSV text into untrusted row objects keyed by the original headers. */
export function parseTrialBalanceCsvRows(raw: string): Record<string, unknown>[] {
  const records = parseRfc4180(raw, ',');
  const headerRec = records[0];
  if (headerRec === undefined) fail('INVALID_INPUT', 'Trial Balance CSV is empty');
  const headers = headerRec.cells.map((cell) => cell.trim());
  if (!headerIndex(headers)) fail('INVALID_INPUT', 'Trial Balance CSV missing an account code column');
  const rows: Record<string, unknown>[] = [];
  for (const rec of records.slice(1)) {
    if (rowIsEmpty(rec.cells)) continue;
    rows.push(recordFromRow(headers, rec.cells));
  }
  if (rows.length === 0) fail('INVALID_INPUT', 'Trial Balance CSV has no account rows');
  return rows;
}
