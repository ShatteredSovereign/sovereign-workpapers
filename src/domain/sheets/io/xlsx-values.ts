/**
 * Numeric/date/boolean value normalization for .xlsx import (no parseFloat; FM-023).
 */
import { fixed8ToDecimalString, parseDecimalToFixed8 } from '../formula/fixed-point.ts';

const SCI_RE = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d{1,3})$/;
const MS_PER_DAY = 86_400_000;
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);
const LEAP_BUG_SERIAL = 60;
const MAX_EXCEL_SERIAL = 2_958_465;
const PLAIN_DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/;

function placeDecimalPoint(digits: string, point: number): string {
  if (point <= 0) return '0.' + '0'.repeat(-point) + digits;
  if (point >= digits.length) return digits + '0'.repeat(point - digits.length);
  return digits.slice(0, point) + '.' + digits.slice(point);
}

function expandScientific(raw: string): string | null {
  const m = SCI_RE.exec(raw);
  if (m === null) return null;
  const whole = m[2] ?? '';
  const digits = whole + (m[3] ?? '');
  const point = whole.length + Number(m[4] ?? '0');
  const sign = m[1] ?? '';
  return sign + placeDecimalPoint(digits, point);
}

/** Normalize an OOXML numeric <v> text to a clean decimal string, or null if not numeric. */
export function normalizeXlsxNumber(raw: string): string | null {
  const text = raw.trim();
  const expanded = PLAIN_DECIMAL_RE.test(text) ? text : expandScientific(text);
  if (expanded === null) return null;
  const fixed = parseDecimalToFixed8(expanded);
  if (fixed === null) return null;
  return fixed8ToDecimalString(fixed);
}

function isoFromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Convert an Excel 1900-system date serial to YYYY-MM-DD (accounting for the 1900 leap-year bug). */
export function excelSerialToIsoDate(serialText: string): string | null {
  if (!/^\d+(?:\.\d+)?$/.test(serialText)) return null;
  const whole = Math.floor(Number(serialText.split('.')[0] ?? '0'));
  if (![Number.isSafeInteger(whole), whole >= 1, whole <= MAX_EXCEL_SERIAL].every(Boolean)) return null;
  if (whole === LEAP_BUG_SERIAL) return '1900-02-28';
  const adjusted = whole < LEAP_BUG_SERIAL ? whole + 1 : whole;
  return isoFromUtcMs(EXCEL_EPOCH_UTC + adjusted * MS_PER_DAY);
}
