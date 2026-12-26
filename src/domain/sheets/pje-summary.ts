/**
 * AJE / RJE / PJE classification and Summary of Unadjusted Differences
 * on Iron Curtain and Rollover bases (AU-C 450).
 */
import { assertCents, fail, sumCents } from '../../core/index.ts';

/** Journal-entry classification used on CPA workpapers. */
export type JournalEntryType = 'AJE' | 'RJE' | 'PJE';

/** AU-C 450 evaluation basis for passed / unadjusted differences. */
export type PjeBasis = 'iron-curtain' | 'rollover';

/** One unadjusted difference included on the PJE summary. */
export interface UnadjustedDifference {
  readonly mappingId: string;
  readonly amountCents: number;
  readonly basis: PjeBasis;
  readonly currentYearIncomeEffectCents: number;
}

/** Iron Curtain and Rollover totals for the Summary of Unadjusted Differences. */
export interface PjeSummary {
  readonly ironCurtainCents: number;
  readonly rolloverCents: number;
  readonly items: readonly UnadjustedDifference[];
}

const ENTRY_TYPES: ReadonlySet<string> = new Set(['AJE', 'RJE', 'PJE']);
const PJE_BASES: ReadonlySet<string> = new Set(['iron-curtain', 'rollover']);

/** Normalize an optional journal-entry type; default AJE. */
export function normalizeEntryType(raw: string | undefined): JournalEntryType {
  if (raw === undefined || raw.trim() === '') return 'AJE';
  const upper = raw.trim().toUpperCase();
  if (!ENTRY_TYPES.has(upper)) fail('INVALID_INPUT', 'entryType must be AJE, RJE, or PJE');
  return upper as JournalEntryType;
}

/** Normalize an optional PJE basis; default iron-curtain. */
export function normalizePjeBasis(raw: string | undefined): PjeBasis {
  if (raw === undefined || raw.trim() === '') return 'iron-curtain';
  const cleaned = raw.trim().toLowerCase();
  if (!PJE_BASES.has(cleaned)) fail('INVALID_INPUT', 'pjeBasis must be iron-curtain or rollover');
  return cleaned as PjeBasis;
}

function incomeEffect(amountCents: number, basis: PjeBasis, priorYearCents: number): number {
  if (basis === 'iron-curtain') return amountCents;
  return amountCents - priorYearCents;
}

/** Build the AU-C 450 Summary of Unadjusted Differences on both bases. */
export function buildPjeSummary(
  items: readonly { readonly mappingId: string; readonly amountCents: number; readonly basis?: PjeBasis; readonly priorYearCents?: number }[],
): PjeSummary {
  const rows: UnadjustedDifference[] = [];
  for (const item of items) {
    const amount = assertCents(item.amountCents, 'amountCents');
    const basis = item.basis ?? 'iron-curtain';
    const prior = assertCents(item.priorYearCents ?? 0, 'priorYearCents');
    rows.push({
      mappingId: item.mappingId,
      amountCents: amount,
      basis,
      currentYearIncomeEffectCents: incomeEffect(amount, basis, prior),
    });
  }
  return {
    ironCurtainCents: sumCents(rows.filter((r) => r.basis === 'iron-curtain').map((r) => r.currentYearIncomeEffectCents)),
    rolloverCents: sumCents(rows.filter((r) => r.basis === 'rollover').map((r) => r.currentYearIncomeEffectCents)),
    items: rows,
  };
}
