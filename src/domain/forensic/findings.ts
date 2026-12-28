/**
 * Deterministic finding constructors for forensic detectors.
 */
import type { ForensicBadge, ForensicFamily, ForensicFinding } from './types.ts';

/** Inputs for a single forensic finding. */
export interface FindingSpec {
  readonly findingId: string;
  readonly family: ForensicFamily;
  readonly badge: ForensicBadge;
  readonly title: string;
  readonly detail: string;
  readonly amountCents: number;
  readonly accountCode: string;
  readonly accountName: string;
  readonly supportingLineIds: readonly string[];
  readonly auditNotes: readonly string[];
}

/** Build a frozen forensic finding from a spec. */
export function makeFinding(spec: FindingSpec): ForensicFinding {
  return {
    findingId: spec.findingId,
    family: spec.family,
    badge: spec.badge,
    title: spec.title,
    detail: spec.detail,
    amountCents: spec.amountCents,
    accountCode: spec.accountCode,
    accountName: spec.accountName,
    supportingLineIds: spec.supportingLineIds,
    auditNotes: spec.auditNotes,
  };
}

/** Sequential finding id with a family prefix. */
export function findingId(prefix: string, index: number): string {
  return prefix + '-' + String(index).padStart(3, '0');
}
