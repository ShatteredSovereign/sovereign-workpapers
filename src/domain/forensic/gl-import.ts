/**
 * Import general-ledger JSON or CSV from sovereign-accounting, QuickBooks, Xero, or Excel.
 */
import { fail, parseJsonSafe, parseRfc4180, readBoundedUtf8 } from '../../core/index.ts';
import { normalizeTbKey } from '../tb-import-row.ts';
import { mapGlRow } from './gl-import-row.ts';
import type { ForensicGlLine } from './types.ts';

const CODE_HEADERS: ReadonlySet<string> = new Set([
  'accountcode', 'code', 'account', 'acct', 'accountnumber',
]);

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

function looksLikeJson(raw: string): boolean {
  return raw.startsWith('{') || raw.startsWith('[');
}

function extractJsonRows(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (parsed === null || typeof parsed !== 'object') fail('INVALID_INPUT', 'GL JSON must be an array or envelope');
  const rec = parsed as Record<string, unknown>;
  for (const key of ['gl', 'lines', 'transactions', 'entries', 'rows', 'data']) {
    const hit = rec[key];
    if (Array.isArray(hit)) return hit;
  }
  fail('INVALID_INPUT', 'GL JSON envelope missing gl/lines/transactions/entries/rows');
}

function recordFromRow(headers: readonly string[], cells: readonly string[]): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (let i = 0; i < headers.length; i++) {
    const key = headers[i];
    if (key !== undefined && key !== '') obj[key] = cells[i] ?? '';
  }
  return obj;
}

function csvRows(raw: string): Record<string, unknown>[] {
  const records = parseRfc4180(raw, ',');
  const headerRec = records[0];
  if (headerRec === undefined) fail('INVALID_INPUT', 'GL CSV is empty');
  const headers = headerRec.cells.map((cell) => cell.trim());
  if (!headers.some((h) => CODE_HEADERS.has(normalizeTbKey(h)))) {
    fail('INVALID_INPUT', 'GL CSV missing an account code column');
  }
  const rows: Record<string, unknown>[] = [];
  for (const rec of records.slice(1)) {
    if (rec.cells.every((cell) => cell.trim() === '')) continue;
    rows.push(recordFromRow(headers, rec.cells));
  }
  if (rows.length === 0) fail('INVALID_INPUT', 'GL CSV has no posting rows');
  return rows;
}

/** Parse untrusted GL JSON or CSV text into integer-cent postings. */
export function importGeneralLedgerText(raw: string): ForensicGlLine[] {
  const text = stripBom(raw).trim();
  if (text.length === 0) fail('INVALID_INPUT', 'General ledger file is empty');
  const csv = !looksLikeJson(text);
  const rows = csv ? csvRows(text) : extractJsonRows(parseJsonSafe(text));
  return rows.map((row, i) => mapGlRow(row, csv, i));
}

/** Read a GL JSON or CSV file from disk and import it fail-closed. */
export function importGeneralLedgerFile(path: string): ForensicGlLine[] {
  return importGeneralLedgerText(readBoundedUtf8(path));
}
