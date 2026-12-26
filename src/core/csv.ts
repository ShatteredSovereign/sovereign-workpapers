/**
 * RFC-4180 CSV parser and spreadsheet formula-injection neutralizer (FM-016).
 * Malformed input fails closed with CSV_MALFORMED and a 1-based line number.
 */
import { stripBidiAndControl } from './sanitize.ts';
import { parseRfc4180 } from './csv-rfc4180.ts';

export { parseRfc4180, type Rfc4180Record } from './csv-rfc4180.ts';

const FORMULA_LEAD_RE = /^[\s]*[=+\-@\t\r]/;

/** Neutralize spreadsheet formula triggers including after leading whitespace (FM-016). */
export function neutralizeCsvCell(raw: string): string {
  const cleaned = stripBidiAndControl(raw);
  if (cleaned.length === 0) return '';
  if (FORMULA_LEAD_RE.test(cleaned)) return `'${cleaned}`;
  return cleaned;
}

/** Format a single CSV cell with formula neutralization and RFC-4180 quoting. */
export function formatCsvCell(raw: string): string {
  const safe = neutralizeCsvCell(raw);
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/** Encode a 2D array of string rows into a formula-safe CSV document. */
export function encodeCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map((cell) => formatCsvCell(cell)).join(',')).join('\n');
}

/** Parse RFC-4180 CSV text into neutralized rows (strips blank trailing lines). */
export function parseCsv(raw: string): string[][] {
  return parseRfc4180(raw, ',').map((rec) => rec.cells.map((cell) => neutralizeCsvCell(cell)));
}
