/**
 * RFC-4180 CSV parser and spreadsheet formula-injection neutralizer (FM-016).
 */
import { stripBidiAndControl } from './sanitize.ts';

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
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/** Encode a 2D array of string rows into a formula-safe CSV document. */
export function encodeCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map((cell) => formatCsvCell(cell)).join(',')).join('\n');
}

interface ParseCursor {
  readonly text: string;
  pos: number;
}

function readQuotedField(cur: ParseCursor): string {
  cur.pos += 1;
  let out = '';
  while (cur.pos < cur.text.length) {
    const ch = cur.text[cur.pos] ?? '';
    if (ch === '"' && cur.text[cur.pos + 1] === '"') {
      out += '"';
      cur.pos += 2;
    } else if (ch === '"') {
      cur.pos += 1;
      return out;
    } else {
      out += ch;
      cur.pos += 1;
    }
  }
  return out;
}

function readPlainField(cur: ParseCursor): string {
  const start = cur.pos;
  while (cur.pos < cur.text.length) {
    const ch = cur.text[cur.pos] ?? '';
    if (ch === ',' || ch === '\n' || ch === '\r') break;
    cur.pos += 1;
  }
  return cur.text.slice(start, cur.pos);
}

function consumeRowBreak(cur: ParseCursor): void {
  if (cur.text[cur.pos] === '\r') cur.pos += 1;
  if (cur.text[cur.pos] === '\n') cur.pos += 1;
}

function readCsvRow(cur: ParseCursor): string[] {
  const row: string[] = [];
  while (cur.pos < cur.text.length) {
    const field = cur.text[cur.pos] === '"' ? readQuotedField(cur) : readPlainField(cur);
    row.push(neutralizeCsvCell(field));
    if (cur.text[cur.pos] !== ',') {
      consumeRowBreak(cur);
      break;
    }
    cur.pos += 1;
  }
  return row;
}

/** Parse RFC-4180 CSV text into neutralized rows (strips blank trailing lines). */
export function parseCsv(raw: string): string[][] {
  const normalized = raw.replace(/^\uFEFF/, '');
  const cur: ParseCursor = { text: normalized, pos: 0 };
  const rows: string[][] = [];
  while (cur.pos < cur.text.length) {
    const row = readCsvRow(cur);
    if (row.length === 1 && row[0] === '') continue;
    rows.push(row);
  }
  return rows;
}
