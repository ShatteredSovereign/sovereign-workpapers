/**
 * Integer basis-point YoY percent deltas with half-away rounding. Zero prior returns null.
 */
import { assertCents, divRoundHalfAway } from '../../core/index.ts';

const BPS_SCALE = 10_000;

/** Compute YoY percent change in basis points, or null when prior balance is zero. */
export function yoyDeltaBps(deltaCents: number, priorCents: number): number | null {
  const delta = assertCents(deltaCents, 'deltaCents');
  const prior = assertCents(priorCents, 'priorCents');
  if (prior === 0) return null;
  return divRoundHalfAway(BigInt(delta) * BigInt(BPS_SCALE), BigInt(Math.abs(prior)));
}

/** Format basis points as a signed percent string with two decimal places (integer math). */
export function formatBpsAsPercent(bps: number): string {
  const checked = assertCents(bps, 'bps');
  const sign = checked < 0 ? '-' : '';
  const abs = Math.abs(checked);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return sign + String(whole) + '.' + frac + '%';
}
