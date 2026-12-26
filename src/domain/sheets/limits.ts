/**
 * Validated resource caps and identifier guards for Custom Workpaper Sheets (FM-029).
 */
import { assertNonEmptyText, assertSafeId, fail } from '../../core/index.ts';

const CAP_FORMULA_LEN = 4_096;
const CAP_TOKENS = 2_048;
const CAP_PARSER_DEPTH = 64;
const CAP_FN_ARGS = 255;
const CAP_ROWS = 5_000;
const CAP_COLS = 200;
const CAP_NON_BLANK_CELLS = 100_000;
const CAP_SHEETS_PER_CLIENT = 200;
const CAP_RANGE_CELLS = 1_000_000;
const CAP_EVAL_STEPS = 5_000_000;
const CAP_CROSS_SHEET_DEPTH = 32;
const CAP_RECALC_BUDGET_MS = 2_000;
const BYTES_PER_MIB = 1024 * 1024;
const CAP_SHEET_MIB = 8;
const CAP_HISTORY_REVISIONS = 20;
const CAP_NOTE_LEN = 2_000;
const CAP_TITLE_LEN = 31;

function assertCap(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('INVALID_INPUT', 'Invalid resource cap ' + name);
  }
  return value;
}

/** Validated compile-time DoS and storage caps (FM-029). */
export const SHEET_LIMITS = {
  MAX_FORMULA_LEN: assertCap(CAP_FORMULA_LEN, 'MAX_FORMULA_LEN'),
  MAX_TOKENS: assertCap(CAP_TOKENS, 'MAX_TOKENS'),
  MAX_PARSER_DEPTH: assertCap(CAP_PARSER_DEPTH, 'MAX_PARSER_DEPTH'),
  MAX_FN_ARGS: assertCap(CAP_FN_ARGS, 'MAX_FN_ARGS'),
  MAX_ROWS: assertCap(CAP_ROWS, 'MAX_ROWS'),
  MAX_COLS: assertCap(CAP_COLS, 'MAX_COLS'),
  MAX_NON_BLANK_CELLS: assertCap(CAP_NON_BLANK_CELLS, 'MAX_NON_BLANK_CELLS'),
  MAX_SHEETS_PER_CLIENT: assertCap(CAP_SHEETS_PER_CLIENT, 'MAX_SHEETS_PER_CLIENT'),
  MAX_RANGE_CELLS_PER_RECALC: assertCap(CAP_RANGE_CELLS, 'MAX_RANGE_CELLS_PER_RECALC'),
  MAX_EVAL_STEPS: assertCap(CAP_EVAL_STEPS, 'MAX_EVAL_STEPS'),
  MAX_CROSS_SHEET_DEPTH: assertCap(CAP_CROSS_SHEET_DEPTH, 'MAX_CROSS_SHEET_DEPTH'),
  RECALC_TIME_BUDGET_MS: assertCap(CAP_RECALC_BUDGET_MS, 'RECALC_TIME_BUDGET_MS'),
  MAX_SHEET_BYTES: assertCap(CAP_SHEET_MIB * BYTES_PER_MIB, 'MAX_SHEET_BYTES'),
  MAX_HISTORY_REVISIONS: assertCap(CAP_HISTORY_REVISIONS, 'MAX_HISTORY_REVISIONS'),
  MAX_NOTE_LEN: assertCap(CAP_NOTE_LEN, 'MAX_NOTE_LEN'),
  MAX_TITLE_LEN: assertCap(CAP_TITLE_LEN, 'MAX_TITLE_LEN'),
} as const;

const WP_REF_RE = /^WP-CUST-[0-9]{2,4}$/;
const CELL_KEY_RE = /^([A-Z]{1,3})([1-9][0-9]{0,3})$/;
const SCHEMA_V1_RE = /^1\.(0|[1-9][0-9]*)$/;
const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

/** Validate a custom workpaper reference (e.g. WP-CUST-01). */
export function assertWpRef(raw: string): string {
  const id = assertSafeId(raw, 'wpRef');
  if (!WP_REF_RE.test(id)) {
    fail('INVALID_INPUT', 'wpRef must match WP-CUST-NN (got "' + raw + '")');
  }
  return id;
}

/** Validate a safe identifier rejecting Windows reserved device names (FM-010). */
export function assertSafeSheetId(raw: string, fieldName: string): string {
  const id = assertSafeId(raw, fieldName);
  if (WINDOWS_RESERVED.has(id.toUpperCase())) {
    fail('PATH_TRAVERSAL', fieldName + ' uses reserved OS filename "' + id + '"');
  }
  return id;
}

/** Validate a sheet title (Excel-compatible <= 31 chars, no ! or brackets). */
export function assertSheetTitle(raw: string): string {
  const clean = assertNonEmptyText(raw, 'title', SHEET_LIMITS.MAX_TITLE_LEN);
  if (/[!/[\]*?:]/.test(clean)) {
    fail('INVALID_INPUT', 'Sheet title must not contain ! / [ ] * ? :');
  }
  return clean;
}

/** Accept any additive schemaVersion with major 1 (1.0, 1.1, ...); fail closed on other majors. */
export function assertSchemaVersionV1(version: unknown): string {
  if (typeof version !== 'string' || !SCHEMA_V1_RE.test(version)) {
    fail('SHEET_SCHEMA_UNSUPPORTED', 'Unsupported custom sheet schemaVersion: ' + String(version));
  }
  return version;
}

/** Validate a canonical uppercase cell key like A1 or C15. */
export function assertSafeCellKey(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (!CELL_KEY_RE.test(upper)) {
    fail('INVALID_INPUT', 'Invalid cell key "' + raw + '"');
  }
  return upper;
}
