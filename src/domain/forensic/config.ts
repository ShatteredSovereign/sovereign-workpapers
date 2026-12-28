/**
 * Default forensic thresholds and fail-closed config validation (integer cents).
 */
import { assertIsoDate, assertNonNegativeCents, fail } from '../../core/index.ts';
import type { ForensicScanConfig } from './types.ts';

/** Default external rounding tolerance: $1.00. */
export const DEFAULT_ROUNDING_TOLERANCE_CENTS = 100;
/** Default YoY dollar flag: $5,000. */
export const DEFAULT_MIN_DOLLAR_VARIANCE_CENTS = 500_000;
/** Default YoY percent flag: 10.00%. */
export const DEFAULT_MIN_PERCENT_VARIANCE_BPS = 1_000;
/** Default capitalization de minimis: $2,500. */
export const DEFAULT_DE_MINIMIS_CENTS = 250_000;
/** Default high capitalization de minimis: $5,000. */
export const DEFAULT_DE_MINIMIS_HIGH_CENTS = 500_000;
/** Default stale payroll lookback in days. */
export const DEFAULT_STALE_PAYROLL_DAYS = 45;

/** Partial config accepted from CLI flags or JSON. */
export interface ForensicConfigPatch {
  readonly roundingToleranceCents?: number;
  readonly minDollarVarianceCents?: number;
  readonly minPercentVarianceBps?: number;
  readonly deMinimisCapitalizationCents?: number;
  readonly deMinimisCapitalizationHighCents?: number;
  readonly stalePayrollDays?: number;
  readonly asOfDate?: string;
  readonly periodStart?: string;
}

function requireNonNegInt(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) fail('INVALID_INPUT', label + ' must be a safe integer');
  return assertNonNegativeCents(value, label);
}

function requirePositiveDays(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('INVALID_INPUT', 'stalePayrollDays must be a positive integer');
  }
  return value;
}

function pickCents(patch: number | undefined, fallback: number, label: string): number {
  return patch === undefined ? fallback : requireNonNegInt(patch, label);
}

function resolveDates(asOfDate: string, periodStart: string, patch: ForensicConfigPatch): { asOf: string; start: string } {
  const asOf = assertIsoDate(patch.asOfDate ?? asOfDate, 'asOfDate');
  const start = assertIsoDate(patch.periodStart ?? periodStart, 'periodStart');
  if (start > asOf) fail('INVALID_INPUT', 'periodStart cannot be after asOfDate');
  return { asOf, start };
}

function resolveDeMinimis(patch: ForensicConfigPatch): { low: number; high: number } {
  const high = pickCents(patch.deMinimisCapitalizationHighCents, DEFAULT_DE_MINIMIS_HIGH_CENTS, 'deMinimisCapitalizationHighCents');
  const low = pickCents(patch.deMinimisCapitalizationCents, DEFAULT_DE_MINIMIS_CENTS, 'deMinimisCapitalizationCents');
  if (low > high) fail('INVALID_INPUT', 'de minimis low threshold cannot exceed high threshold');
  return { low, high };
}

/** Build a complete forensic config from optional overrides and period dates. */
export function resolveForensicConfig(
  asOfDate: string,
  periodStart: string,
  patch: ForensicConfigPatch = {},
): ForensicScanConfig {
  const dates = resolveDates(asOfDate, periodStart, patch);
  const deMinimis = resolveDeMinimis(patch);
  return {
    roundingToleranceCents: pickCents(patch.roundingToleranceCents, DEFAULT_ROUNDING_TOLERANCE_CENTS, 'roundingToleranceCents'),
    minDollarVarianceCents: pickCents(patch.minDollarVarianceCents, DEFAULT_MIN_DOLLAR_VARIANCE_CENTS, 'minDollarVarianceCents'),
    minPercentVarianceBps: pickCents(patch.minPercentVarianceBps, DEFAULT_MIN_PERCENT_VARIANCE_BPS, 'minPercentVarianceBps'),
    deMinimisCapitalizationCents: deMinimis.low,
    deMinimisCapitalizationHighCents: deMinimis.high,
    stalePayrollDays: patch.stalePayrollDays === undefined ? DEFAULT_STALE_PAYROLL_DAYS : requirePositiveDays(patch.stalePayrollDays),
    asOfDate: dates.asOf,
    periodStart: dates.start,
  };
}
