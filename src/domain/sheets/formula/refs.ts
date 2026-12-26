/**
 * A1 cell coordinate parsing and formatting helpers (cols A..GR = 1..200, rows 1..5000).
 */
import { SHEET_LIMITS } from '../limits.ts';

const ASCII_UPPER_A = 65;
const ASCII_BEFORE_A = 64;
const ALPHABET_LEN = 26;

/** Parsed A1 cell coordinate with optional sheet qualifier and absolute-ref flags. */
export interface ParsedRef {
  readonly sheet?: string;
  readonly row: number;
  readonly col: number;
  readonly absRow: boolean;
  readonly absCol: boolean;
}

const REF_BODY_RE = /^(\$?)([A-Z]{1,3})(\$?)([1-9][0-9]{0,3})$/;

/** Convert 1-based column index (1 -> A, 27 -> AA, 200 -> GR) to column letters. */
export function colIndexToLetters(col: number): string {
  let n = col;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % ALPHABET_LEN;
    out = String.fromCharCode(ASCII_UPPER_A + rem) + out;
    n = Math.floor((n - 1) / ALPHABET_LEN);
  }
  return out;
}

/** Convert uppercase column letters (A..GR) to 1-based column index; returns -1 if out of bounds. */
export function lettersToColIndex(letters: string): number {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i) - ASCII_BEFORE_A;
    if (code < 1 || code > ALPHABET_LEN) return -1;
    col = col * ALPHABET_LEN + code;
  }
  return col >= 1 && col <= SHEET_LIMITS.MAX_COLS ? col : -1;
}

/** Return true iff (row, col) is within the allowed v1 grid bounds. */
export function isValidCoord(row: number, col: number): boolean {
  return (
    Number.isSafeInteger(row) &&
    Number.isSafeInteger(col) &&
    row >= 1 &&
    row <= SHEET_LIMITS.MAX_ROWS &&
    col >= 1 &&
    col <= SHEET_LIMITS.MAX_COLS
  );
}

/** Format 1-based (row, col) to canonical uppercase cell key like "C12". */
export function formatCellKey(row: number, col: number): string {
  return colIndexToLetters(col) + String(row);
}

/** Parse a local A1 reference token (with optional $ markers) into coordinates, or null if invalid. */
export function parseLocalCellRef(raw: string, sheet?: string): ParsedRef | null {
  const m = REF_BODY_RE.exec(raw.toUpperCase());
  if (m === null) return null;
  const col = lettersToColIndex(m[2] ?? '');
  const row = Number(m[4] ?? '0');
  if (!isValidCoord(row, col)) return null;
  return {
    ...(sheet !== undefined ? { sheet } : {}),
    row,
    col,
    absCol: m[1] === '$',
    absRow: m[3] === '$',
  };
}
