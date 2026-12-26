/**
 * Strict integer-cent and 8-decimal fixed-point math (FM-023, FM-029).
 * Zero parseFloat / toFixed; uses BigInt half-away-from-zero rounding for exact splits.
 */
import { fail } from './errors.ts';

/** Scale factor for 8-decimal fixed-point interests (1.00000000 = 100_000_000). */
export const FIXED8_SCALE = 100_000_000;
const CENTS_PER_DOLLAR = 100;
const MONEY_RE = /^(-?)(?:\$)?(\d+)(?:\.(\d{1,2}))?$/;
const FIXED8_RE = /^(-?)(\d+)(?:\.(\d{1,8}))?$/;

/** Assert value is a safe finite integer representing cents. */
export function assertCents(value: number, label = 'amount'): number {
  if (!Number.isSafeInteger(value)) {
    fail('INVALID_MONEY', `${label} must be a safe integer in cents`);
  }
  return value;
}

/** Assert value is a safe non-negative integer in cents. */
export function assertNonNegativeCents(value: number, label = 'amount'): number {
  const checked = assertCents(value, label);
  if (checked < 0) fail('INVALID_MONEY', `${label} cannot be negative`);
  return checked;
}

/** Parse a currency string (e.g. "$1,234.56" or "(45.10)") into exact integer cents. */
function unwrapParens(trimmed: string): { isParen: boolean; inner: string } {
  const isParen = trimmed.startsWith('(') && trimmed.endsWith(')');
  const sliced = isParen ? trimmed.slice(1, -1) : trimmed;
  return { isParen, inner: sliced.replaceAll(',', '').trim() };
}

/** Parse a currency string (e.g. "$1,234.56" or "(45.10)") into exact integer cents. */
export function parseMoneyToCents(raw: string, label = 'amount'): number {
  const { isParen, inner } = unwrapParens(raw.trim());
  const match = MONEY_RE.exec(inner);
  if (match === null) fail('INVALID_MONEY', `Invalid ${label}: "${raw}"`);
  const neg = isParen || match[1] === '-';
  const frac = (match[3] ?? '').padEnd(2, '0');
  const cents = Number(match[2]) * CENTS_PER_DOLLAR + Number(frac);
  if (!Number.isSafeInteger(cents)) fail('INVALID_MONEY', `${label} exceeds safe integer range`);
  return neg && cents !== 0 ? -cents : cents;
}

/** Format integer cents as a signed decimal string (e.g. -1234 -> "-12.34"). */
export function formatCents(cents: number): string {
  const checked = assertCents(cents);
  const sign = checked < 0 ? '-' : '';
  const abs = Math.abs(checked);
  const dollars = Math.floor(abs / CENTS_PER_DOLLAR);
  const rem = String(abs % CENTS_PER_DOLLAR).padStart(2, '0');
  return `${sign}${dollars}.${rem}`;
}

/** Sum an iterable of integer cent values safely. */
export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total += assertCents(v);
    if (!Number.isSafeInteger(total)) fail('INVALID_MONEY', 'Cent sum overflow');
  }
  return total;
}

/** Divide BigInt numerator by positive BigInt denominator using half-away-from-zero rounding. */
export function divRoundHalfAway(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) fail('INVALID_DECIMAL', 'Denominator must be positive');
  const sign = numerator < 0n ? -1n : 1n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  const result = Number(sign * rounded);
  if (!Number.isSafeInteger(result)) fail('INVALID_MONEY', 'Rounded result exceeds safe integer');
  return result;
}

/** Multiply integer cents by a rational ratio (numerator / denominator) with half-away rounding. */
export function mulCentsByRatio(cents: number, numerator: number, denominator: number): number {
  const c = assertCents(cents, 'cents');
  const num = assertCents(numerator, 'numerator');
  const den = assertCents(denominator, 'denominator');
  if (den <= 0) fail('INVALID_DECIMAL', 'Ratio denominator must be positive');
  return divRoundHalfAway(BigInt(c) * BigInt(num), BigInt(den));
}

/** Assert value is a safe integer in 8-decimal fixed-point units (1.0 = 100_000_000). */
export function assertFixed8(value: number, label = 'decimal'): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > FIXED8_SCALE) {
    fail('INVALID_DECIMAL', `${label} must be between 0 and 1.00000000`);
  }
  return value;
}

/** Parse a decimal string (up to 8 fractional digits) into FIXED8 integer units. */
export function parseFixed8(raw: string, label = 'decimal'): number {
  const trimmed = raw.trim();
  const match = FIXED8_RE.exec(trimmed);
  if (match === null || match[1] === '-') {
    fail('INVALID_DECIMAL', `Invalid ${label}: "${raw}"`);
  }
  const whole = Number(match[2]);
  const frac = (match[3] ?? '').padEnd(8, '0');
  const value = whole * FIXED8_SCALE + Number(frac);
  return assertFixed8(value, label);
}

/** Format FIXED8 integer units as an exact 8-decimal string. */
export function formatFixed8(value: number): string {
  const checked = assertNonNegativeCents(value, 'decimal');
  const whole = Math.floor(checked / FIXED8_SCALE);
  const frac = String(checked % FIXED8_SCALE).padStart(8, '0');
  return `${whole}.${frac}`;
}

/** Multiply integer cents by a FIXED8 decimal interest (exact half-away rounding). */
export function mulCentsByFixed8(cents: number, fixed8: number): number {
  const c = assertCents(cents, 'cents');
  const f = assertFixed8(fixed8, 'interest');
  return divRoundHalfAway(BigInt(c) * BigInt(f), BigInt(FIXED8_SCALE));
}
