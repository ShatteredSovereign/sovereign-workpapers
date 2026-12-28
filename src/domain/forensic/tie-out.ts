/**
 * Two-tier tie-out: internal books/AJEs exact $0.00; external docs use rounding tolerance.
 */
import { assertCents, assertNonNegativeCents, formatCents } from '../../core/index.ts';
import type { ForensicBadge } from './types.ts';

/** Result of classifying a signed variance in integer cents. */
export interface TieOutDecision {
  readonly varianceCents: number;
  readonly badge: ForensicBadge;
  readonly auditNote: string;
}

/** Classify an internal ledger/rollforward/AJE variance. Non-zero is always a CPA exception. */
export function classifyInternalVariance(varianceCents: number, label: string): TieOutDecision {
  const variance = assertCents(varianceCents, 'varianceCents');
  if (variance === 0) {
    return { varianceCents: 0, badge: 'TIED', auditNote: label + ' tied at $0.00' };
  }
  return {
    varianceCents: variance,
    badge: 'CPA_EXCEPTION',
    auditNote: label + ' internal break ' + formatCents(variance) + ' (must equal $0.00)',
  };
}

/** Classify an external client-document / prior-return variance against rounding tolerance. */
export function classifyExternalVariance(
  varianceCents: number,
  roundingToleranceCents: number,
  label: string,
): TieOutDecision {
  const variance = assertCents(varianceCents, 'varianceCents');
  const tolerance = assertNonNegativeCents(roundingToleranceCents, 'roundingToleranceCents');
  if (variance === 0) {
    return { varianceCents: 0, badge: 'TIED', auditNote: label + ' tied at $0.00' };
  }
  const abs = Math.abs(variance);
  if (abs <= tolerance) {
    return {
      varianceCents: variance,
      badge: 'ROUNDING_VARIANCE',
      auditNote:
        label +
        ' immaterial drift ' +
        formatCents(variance) +
        ' tagged ROUNDING_VARIANCE (tolerance ' +
        formatCents(tolerance) +
        ')',
    };
  }
  return {
    varianceCents: variance,
    badge: 'CPA_EXCEPTION',
    auditNote:
      label +
      ' variance ' +
      formatCents(variance) +
      ' exceeds rounding tolerance ' +
      formatCents(tolerance),
  };
}

/** Absolute integer-cent magnitude. */
export function absCents(value: number): number {
  return Math.abs(assertCents(value, 'amount'));
}
