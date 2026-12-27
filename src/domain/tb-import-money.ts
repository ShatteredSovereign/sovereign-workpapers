/**
 * Integer-cent conversion for Trial Balance import. JSON *Cents fields stay
 * exact integers; CSV debit/credit columns convert from dollars with zero loss.
 */
import { fail, parseMoneyToCents } from '../core/index.ts';

const INT_CENTS_RE = /^-?\d+$/;

function unwrapNeutralized(raw: string): string {
  return raw.startsWith("'") && raw.length > 1 ? raw.slice(1) : raw;
}

/** Parse a JSON or CSV integer-cent value; floats and non-integers fail closed. */
export function parseIntegerCents(raw: unknown, label: string): number {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw)) fail('INVALID_MONEY', label + ' must be a safe integer in cents');
    return raw;
  }
  if (typeof raw === 'string' && INT_CENTS_RE.test(raw.trim())) {
    const value = Number(raw.trim());
    if (!Number.isSafeInteger(value)) fail('INVALID_MONEY', label + ' exceeds safe integer range');
    return value;
  }
  fail('INVALID_MONEY', 'Invalid ' + label + ': expected integer cents');
}

function jsonLooksLikeDollars(raw: string): boolean {
  return /[.$(),]/.test(raw);
}

function jsonIntegerLike(raw: unknown): boolean {
  return typeof raw === 'number' || (typeof raw === 'string' && INT_CENTS_RE.test(raw.trim()));
}

function jsonStringToCents(raw: string, key: string): number {
  return parseMoneyToCents(unwrapNeutralized(raw.trim()), key);
}

/** Convert a JSON money field to integer cents without floating-point math. */
export function jsonFieldToCents(raw: unknown, key: string): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  if (key.toLowerCase().includes('cent') || jsonIntegerLike(raw)) return parseIntegerCents(raw, key);
  if (typeof raw === 'string') return jsonStringToCents(raw, key);
  fail('INVALID_MONEY', 'Invalid ' + key);
}

/** Convert a CSV money cell to integer cents. Headers containing "cent" stay integers. */
export function csvFieldToCents(raw: string, header: string): number {
  const trimmed = unwrapNeutralized(raw.trim());
  if (trimmed === '') return 0;
  if (header.toLowerCase().includes('cent')) return parseIntegerCents(trimmed, header);
  if (jsonLooksLikeDollars(trimmed) || INT_CENTS_RE.test(trimmed)) {
    return parseMoneyToCents(trimmed, header);
  }
  fail('INVALID_MONEY', 'Invalid ' + header + ': "' + raw + '"');
}
