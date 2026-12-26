/**
 * Shared-formula expansion: shift relative A1 references by a row/column delta (Excel semantics).
 * Linear scan; references inside string literals or quoted sheet names are left untouched.
 */
import { colIndexToLetters, lettersToColIndex, parseLocalCellRef } from '../formula/refs.ts';
import { SHEET_LIMITS } from '../limits.ts';

const REF_AT_RE = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})/;
const IDENT_CHAR_RE = /[A-Za-z0-9_.$]/;

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && IDENT_CHAR_RE.test(ch);
}

function skipQuoted(formula: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < formula.length) {
    if (formula[i] === quote) {
      if (formula[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return formula.length;
}

function shiftedAxis(value: number, absolute: boolean, delta: number, max: number): number {
  const next = absolute ? value : value + delta;
  return next < 1 || next > max ? -1 : next;
}

function shiftRef(m: RegExpExecArray, dRow: number, dCol: number): string {
  const absCol = m[1] === '$';
  const absRow = m[3] === '$';
  const col = lettersToColIndex((m[2] ?? '').toUpperCase());
  const nextCol = shiftedAxis(col, absCol, dCol, SHEET_LIMITS.MAX_COLS);
  const nextRow = shiftedAxis(Number(m[4] ?? '0'), absRow, dRow, SHEET_LIMITS.MAX_ROWS);
  const invalid = [col < 1, nextCol < 1, nextRow < 1];
  if (invalid.includes(true)) return '#REF!';
  return (absCol ? '$' : '') + colIndexToLetters(nextCol) + (absRow ? '$' : '') + String(nextRow);
}

function followedByCall(formula: string, after: number): boolean {
  let i = after;
  while (formula[i] === ' ') i += 1;
  return formula[i] === '(';
}

function tryShiftAt(formula: string, i: number, delta: readonly [number, number]): { text: string; next: number } | null {
  if (isIdentChar(formula[i - 1])) return null;
  const m = REF_AT_RE.exec(formula.slice(i, i + 16));
  if (m === null) return null;
  const end = i + m[0].length;
  if (isIdentChar(formula[end]) || formula[end] === '(' || followedByCall(formula, end)) return null;
  if (formula[end] === '!') return null;
  return { text: shiftRef(m, delta[0], delta[1]), next: end };
}

/** Shift relative references in a formula body (without leading '=') by dRow/dCol. */
export function shiftFormulaRefs(formula: string, dRow: number, dCol: number): string {
  let out = '';
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i] ?? '';
    if (ch === '"' || ch === "'") {
      const next = skipQuoted(formula, i, ch);
      out += formula.slice(i, next);
      i = next;
      continue;
    }
    const shifted = tryShiftAt(formula, i, [dRow, dCol]);
    if (shifted !== null) {
      out += shifted.text;
      i = shifted.next;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

const FN_CALL_RE = /(?:^|[^A-Za-z0-9_.])((?:_xlfn\.)?[A-Za-z_][A-Za-z0-9_.]*)\s*\(/g;

/** List upper-cased function names called by a formula (outside string literals). */
export function listFormulaFunctions(formula: string): string[] {
  let stripped = '';
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i] ?? '';
    if (ch === '"' || ch === "'") {
      i = skipQuoted(formula, i, ch);
      stripped += ' ';
      continue;
    }
    stripped += ch;
    i += 1;
  }
  const names: string[] = [];
  for (const m of stripped.matchAll(FN_CALL_RE)) names.push((m[1] ?? '').toUpperCase());
  return names;
}

/** Parse an A1 cell reference attribute like "C15" into coordinates, or null. */
export function parseCellAddress(ref: string): { row: number; col: number } | null {
  const parsed = parseLocalCellRef(ref.replaceAll('$', ''));
  return parsed === null ? null : { row: parsed.row, col: parsed.col };
}
