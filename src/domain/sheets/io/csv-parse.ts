/**
 * Formula-aware RFC-4180 CSV/TSV parser and cell classifier (WP-CS-07).
 */
import { sanitizeUntrustedText } from '../../../core/index.ts';
import { parseDecimalToFixed8 } from '../formula/fixed-point.ts';
import { formatCellKey } from '../formula/refs.ts';
import { SHEET_LIMITS } from '../limits.ts';
import type { CsvImportReport, SheetCell } from '../types.ts';

interface Cursor { readonly text: string; readonly delim: string; pos: number; }

const NEUTRALIZED_TRIGGER_RE = /^'[=+\-@]/;

function readQuoted(cur: Cursor): string {
  cur.pos += 1;
  let out = '';
  while (cur.pos < cur.text.length) {
    const ch = cur.text[cur.pos] ?? '';
    if (ch === '"' && cur.text[cur.pos + 1] === '"') { out += '"'; cur.pos += 2; continue; }
    if (ch === '"') { cur.pos += 1; return out; }
    out += ch;
    cur.pos += 1;
  }
  return out;
}

function readPlain(cur: Cursor): string {
  const start = cur.pos;
  while (cur.pos < cur.text.length) {
    const ch = cur.text[cur.pos] ?? '';
    if (ch === cur.delim || ch === '\n' || ch === '\r') break;
    cur.pos += 1;
  }
  return cur.text.slice(start, cur.pos);
}

function consumeLineBreak(cur: Cursor): void {
  if (cur.text[cur.pos] === '\r') cur.pos += 1;
  if (cur.text[cur.pos] === '\n') cur.pos += 1;
}

function readDelimitedRow(cur: Cursor): string[] {
  const row: string[] = [];
  while (cur.pos < cur.text.length) {
    row.push(cur.text[cur.pos] === '"' ? readQuoted(cur) : readPlain(cur));
    if (cur.text[cur.pos] !== cur.delim) { consumeLineBreak(cur); break; }
    cur.pos += 1;
  }
  return row;
}

/** Parse raw RFC-4180 CSV or TSV WITHOUT neutralizing leading '=' (WP-CS-07). */
export function parseRawDelimited(raw: string, delimiter: ',' | '\t' = ','): string[][] {
  const cur: Cursor = { text: raw.replace(/^\uFEFF/, ''), delim: delimiter, pos: 0 };
  const rows: string[][] = [];
  while (cur.pos < cur.text.length) {
    const row = readDelimitedRow(cur);
    if (row.length === 1 && row[0] === '') continue;
    rows.push(row);
  }
  return rows;
}

function classifyImportedCell(clean: string): SheetCell | null {
  if (clean.length === 0) return null;
  if (clean.startsWith('=')) return { input: clean, kind: 'formula' };
  if (NEUTRALIZED_TRIGGER_RE.test(clean)) return { input: clean.slice(1), kind: 'text' };
  const upper = clean.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE') return { input: upper, kind: 'boolean' };
  return parseDecimalToFixed8(clean) !== null ? { input: clean, kind: 'number' } : { input: clean, kind: 'text' };
}

function importRow(
  row: readonly string[],
  rowIdx: number,
  cells: Record<string, SheetCell>,
  acc: { formulas: number; stripped: number; flags: Set<string> },
): void {
  const cLimit = Math.min(row.length, SHEET_LIMITS.MAX_COLS);
  for (let c = 0; c < cLimit; c++) {
    const san = sanitizeUntrustedText(row[c] ?? '');
    acc.stripped += san.strippedInvisibleCount;
    san.injectionFlags.forEach((f) => acc.flags.add(f));
    const cell = classifyImportedCell(san.sanitized.trim());
    if (cell !== null) {
      acc.formulas += cell.kind === 'formula' ? 1 : 0;
      cells[formatCellKey(rowIdx + 1, c + 1)] = cell;
    }
  }
}

/** Import a CSV or TSV string into a SheetCell map with a structured sanitization report. */
export function importDelimitedToCells(
  raw: string,
  delimiter: ',' | '\t' = ',',
): { readonly cells: Readonly<Record<string, SheetCell>>; readonly report: CsvImportReport } {
  const rows = parseRawDelimited(raw, delimiter);
  const cells: Record<string, SheetCell> = {};
  const acc = { formulas: 0, stripped: 0, flags: new Set<string>() };
  const rowLimit = Math.min(rows.length, SHEET_LIMITS.MAX_ROWS);
  let colCount = 0;
  for (let r = 0; r < rowLimit; r++) {
    const row = rows[r] ?? [];
    colCount = Math.max(colCount, Math.min(row.length, SHEET_LIMITS.MAX_COLS));
    importRow(row, r, cells, acc);
  }
  return {
    cells,
    report: {
      rowCount: rowLimit,
      colCount,
      cellCount: Object.keys(cells).length,
      formulaCount: acc.formulas,
      strippedInvisibleCount: acc.stripped,
      injectionFlags: [...acc.flags],
    },
  };
}
