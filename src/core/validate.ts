/**
 * Shared input validators with strict finite-number and bounds checks (FM-029).
 */
import { fail } from './errors.ts';
import { stripBidiAndControl } from './sanitize.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_MAX_TEXT = 240;
const ISO_DATE_LEN = 10;

/** Validate a safe identifier (alphanumeric, dash, underscore, dot; 1..64 chars). */
export function assertSafeId(raw: string, label = 'id'): string {
  const cleaned = stripBidiAndControl(raw);
  if (!SAFE_ID_RE.test(cleaned) || cleaned.includes('..')) {
    fail('INVALID_INPUT', `Invalid ${label}: must match [a-zA-Z0-9_.-] without ".."`);
  }
  return cleaned;
}

/** Validate sanitized non-empty text with bounded length. */
export function assertNonEmptyText(raw: string, label = 'text', maxLen = DEFAULT_MAX_TEXT): string {
  const cleaned = stripBidiAndControl(raw);
  if (cleaned.length === 0 || cleaned.length > maxLen) {
    fail('INVALID_INPUT', `${label} must be 1..${maxLen} characters`);
  }
  return cleaned;
}

/** Validate an ISO-8601 calendar date (YYYY-MM-DD). */
export function assertIsoDate(raw: string, label = 'date'): string {
  const cleaned = stripBidiAndControl(raw);
  if (!ISO_DATE_RE.test(cleaned)) {
    fail('INVALID_INPUT', `Invalid ${label}: expected YYYY-MM-DD`);
  }
  const parsed = new Date(`${cleaned}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, ISO_DATE_LEN) !== cleaned) {
    fail('INVALID_INPUT', `Invalid calendar ${label}: ${cleaned}`);
  }
  return cleaned;
}

/** Validate an ISO-8601 UTC timestamp string and return its epoch milliseconds. */
export function parseIsoTimestampMs(raw: string, label = 'timestamp'): number {
  const cleaned = stripBidiAndControl(raw);
  const ms = Date.parse(cleaned);
  if (!Number.isFinite(ms)) {
    fail('INVALID_INPUT', `Invalid ${label}: expected ISO-8601 timestamp`);
  }
  return ms;
}

/** Assert a numeric cap/threshold is finite and non-negative (FM-029). */
export function assertFiniteNonNegative(value: number, label = 'value'): number {
  if (!Number.isFinite(value) || value < 0) {
    fail('INVALID_INPUT', `${label} must be a finite non-negative number`);
  }
  return value;
}

/** Assert a positive integer count or quantity. */
export function assertPositiveInt(value: number, label = 'count'): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('INVALID_INPUT', `${label} must be a positive integer`);
  }
  return value;
}
