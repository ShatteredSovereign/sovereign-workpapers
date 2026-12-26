/**
 * Exact BigInt 8-decimal fixed-point arithmetic for Custom Workpaper Sheets (FM-023, FM-029).
 * Zero parseFloat / toFixed; Excel-matching half-away-from-zero rounding.
 */
import { assertCents } from '../../../core/index.ts';

/** 10^8 scale factor matching FIXED8_SCALE. */
export const FP_SCALE = 100_000_000n;
const CENTS_TO_FP = 1_000_000n;
const MAX_MAGNITUDE = 1_000_000_000_000_000n * FP_SCALE; // 10^15 dollars
const PLAIN_NUM_RE = /^([+-]?)(\d+)(?:\.(\d+))?$/;
const FP_DECIMALS = 8;
const ASCII_ZERO = 48;
const ROUND_HALF_DIGIT = 5;
const MIN_ROUND_DIGITS = -8;
const MAX_ROUND_DIGITS = 8;

/** Return null if |v| exceeds the 10^15 dollar magnitude cap. */
export function checkMagnitude(v: bigint): bigint | null {
  const abs = v < 0n ? -v : v;
  return abs > MAX_MAGNITUDE ? null : v;
}

/** Exact BigInt division with half-away-from-zero rounding. */
export function divBigIntHalfAway(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new RangeError('Division by zero');
  const neg = (num < 0n) !== (den < 0n);
  const a = num < 0n ? -num : num;
  const b = den < 0n ? -den : den;
  const q = a / b;
  const r = a % b;
  const rounded = r * 2n >= b ? q + 1n : q;
  return neg ? -rounded : rounded;
}

function stripMoneyDecorators(raw: string): { text: string; neg: boolean; pct: boolean } {
  let s = raw.trim();
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    neg = true;
    s = s.slice(1, -1).trim();
  }
  let pct = false;
  if (s.endsWith('%')) {
    pct = true;
    s = s.slice(0, -1).trim();
  }
  s = s.replaceAll('$', '').replaceAll(',', '').trim();
  return { text: s, neg, pct };
}

function parseFracTo8(frac: string): { scaled: bigint; carry: bigint } {
  if (frac.length <= FP_DECIMALS) return { scaled: BigInt(frac.padEnd(FP_DECIMALS, '0')), carry: 0n };
  const kept = BigInt(frac.slice(0, FP_DECIMALS));
  const roundUp = (frac.charCodeAt(FP_DECIMALS) - ASCII_ZERO) >= ROUND_HALF_DIGIT;
  const bumped = roundUp ? kept + 1n : kept;
  if (bumped >= FP_SCALE) return { scaled: bumped - FP_SCALE, carry: 1n };
  return { scaled: bumped, carry: 0n };
}

/** Parse a decimal, currency, accounting-negative, or percent string to 1e8 BigInt without parseFloat. */
export function parseDecimalToFixed8(raw: string): bigint | null {
  const { text, neg, pct } = stripMoneyDecorators(raw);
  const m = PLAIN_NUM_RE.exec(text);
  if (m === null) return null;
  const signNeg = neg !== (m[1] === '-');
  const whole = BigInt(m[2] ?? '0');
  const { scaled, carry } = parseFracTo8(m[3] ?? '');
  let value = (whole + carry) * FP_SCALE + scaled;
  if (pct) value = divBigIntHalfAway(value, 100n);
  if (signNeg && value !== 0n) value = -value;
  return checkMagnitude(value);
}

/** Multiply two 1e8 fixed-point numbers with half-away rounding at 8 decimals. */
export function mulFixed8(a: bigint, b: bigint): bigint | null {
  return checkMagnitude(divBigIntHalfAway(a * b, FP_SCALE));
}

/** Divide two 1e8 fixed-point numbers; caller checks b === 0n for #DIV/0!. */
export function divFixed8(a: bigint, b: bigint): bigint | null {
  return checkMagnitude(divBigIntHalfAway(a * FP_SCALE, b));
}

function powPositive(base: bigint, count: bigint): bigint | null {
  let acc = FP_SCALE;
  for (let i = 0n; i < count; i += 1n) {
    const next = mulFixed8(acc, base);
    if (next === null) return null;
    acc = next;
  }
  return acc;
}

function finalizePow(pos: bigint | null, neg: boolean): bigint | null {
  if (pos === null || !neg) return pos;
  return pos === 0n ? null : divFixed8(FP_SCALE, pos);
}

/** Integer exponentiation on 1e8 fixed-point values; rejects non-integer or huge exponents. */
export function powFixed8(base: bigint, exp: bigint): bigint | null {
  if (exp % FP_SCALE !== 0n) return null;
  const n = exp / FP_SCALE;
  if (n < -100n || n > 100n) return null;
  const neg = n < 0n;
  return finalizePow(powPositive(base, neg ? -n : n), neg);
}

/** Excel-compatible ROUND(v, digits) using half-away-from-zero for digits in -8..8. */
export function roundFixed8(v: bigint, digits: number): bigint | null {
  if (!Number.isSafeInteger(digits) || digits < MIN_ROUND_DIGITS || digits > MAX_ROUND_DIGITS) return null;
  const shift = FP_DECIMALS - digits;
  const factor = 10n ** BigInt(shift);
  return checkMagnitude(divBigIntHalfAway(v, factor) * factor);
}

/** Convert 1e8 fixed-point dollars to exact integer cents (half-away rounding). */
export function fixed8ToCents(v: bigint): number {
  const centsBig = divBigIntHalfAway(v, CENTS_TO_FP);
  return assertCents(Number(centsBig), 'fixed8ToCents');
}

/** Convert exact integer cents to 1e8 fixed-point dollars. */
export function centsToFixed8(cents: number): bigint {
  return BigInt(assertCents(cents, 'centsToFixed8')) * CENTS_TO_FP;
}

function formatFracPart(abs: bigint, fixedDecimals: number | undefined): string {
  const fracRaw = (abs % FP_SCALE).toString().padStart(FP_DECIMALS, '0');
  if (fixedDecimals === undefined) return fracRaw.replace(/0+$/, '');
  return fracRaw.slice(0, Math.max(0, fixedDecimals));
}

/** Format a 1e8 fixed-point value as a clean decimal string (trimming trailing zeros unless fixed). */
export function fixed8ToDecimalString(v: bigint, fixedDecimals?: number): string {
  const rounded = fixedDecimals !== undefined ? (roundFixed8(v, fixedDecimals) ?? v) : v;
  const abs = rounded < 0n ? -rounded : rounded;
  const whole = abs / FP_SCALE;
  const frac = formatFracPart(abs, fixedDecimals);
  const prefix = rounded < 0n ? '-' : '';
  return frac.length > 0 ? prefix + String(whole) + '.' + frac : prefix + String(whole);
}
