/**
 * AJE / RJE / PJE classification and Summary of Unadjusted Differences
 * evaluated on both Iron Curtain and Rollover bases (AU-C 450).
 */
import { assertCents, assertNonNegativeCents, fail, sumCents } from '../../core/index.ts';

/** Journal-entry classification used on CPA workpapers. */
export type JournalEntryType = 'AJE' | 'RJE' | 'PJE';

/** AU-C 450 evaluation basis for passed / unadjusted differences. */
export type PjeBasis = 'iron-curtain' | 'rollover';

/** One unadjusted difference included on the PJE summary. */
export interface UnadjustedDifference {
  readonly mappingId: string;
  readonly amountCents: number;
  readonly priorYearCents: number;
  readonly ironCurtainEffectCents: number;
  readonly rolloverEffectCents: number;
  readonly currentYearIncomeEffectCents: number;
  readonly clearlyTrivial: boolean;
}

/** Iron Curtain and Rollover totals for the Summary of Unadjusted Differences. */
export interface PjeSummary {
  readonly ironCurtainCents: number;
  readonly rolloverCents: number;
  readonly materialityCents: number;
  readonly clearlyTrivialCents: number;
  readonly ironCurtainMaterial: boolean;
  readonly rolloverMaterial: boolean;
  readonly materialityBreach: boolean;
  readonly items: readonly UnadjustedDifference[];
  readonly trivialItems: readonly UnadjustedDifference[];
  readonly evaluation: 'PASS_UNADJUSTED_DIFFERENCES_IMMATERIAL' | 'MATERIAL_UNADJUSTED_DIFFERENCES';
  readonly clientId?: string;
  readonly engagementId?: string;
}

/** Input row for one SUD / PJE item. */
export interface PjeSummaryItemInput {
  readonly mappingId: string;
  readonly amountCents: number;
  readonly basis?: PjeBasis;
  readonly priorYearCents?: number;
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

function isClearlyTrivial(ironCurtainCents: number, rolloverCents: number, thresholdCents: number): boolean {
  if (thresholdCents <= 0) return false;
  return Math.abs(ironCurtainCents) < thresholdCents && Math.abs(rolloverCents) < thresholdCents;
}

function toDifference(item: PjeSummaryItemInput, clearlyTrivialCents: number): UnadjustedDifference {
  const amount = assertCents(item.amountCents, 'amountCents');
  const prior = assertCents(item.priorYearCents ?? 0, 'priorYearCents');
  if (item.basis !== undefined) normalizePjeBasis(item.basis);
  const rolloverEffectCents = amount - prior;
  return {
    mappingId: item.mappingId,
    amountCents: amount,
    priorYearCents: prior,
    ironCurtainEffectCents: amount,
    rolloverEffectCents,
    currentYearIncomeEffectCents: rolloverEffectCents,
    clearlyTrivial: isClearlyTrivial(amount, rolloverEffectCents, clearlyTrivialCents),
  };
}

function postedRows(rows: readonly UnadjustedDifference[]): UnadjustedDifference[] {
  return rows.filter((row) => !row.clearlyTrivial);
}

/** Build the AU-C 450 SUD with every item evaluated on both Iron Curtain and Rollover bases. */
export function buildPjeSummary(
  items: readonly PjeSummaryItemInput[],
  materialityCents = 0,
  clearlyTrivialCents = 0,
): PjeSummary {
  const safeMat = assertNonNegativeCents(materialityCents, 'materialityCents');
  const safeTrivial = assertNonNegativeCents(clearlyTrivialCents, 'clearlyTrivialCents');
  const rows = items.map((item) => toDifference(item, safeTrivial));
  const posted = postedRows(rows);
  const ironCurtainCents = sumCents(posted.map((r) => r.ironCurtainEffectCents));
  const rolloverCents = sumCents(posted.map((r) => r.rolloverEffectCents));
  const ironCurtainMaterial = Math.abs(ironCurtainCents) > safeMat;
  const rolloverMaterial = Math.abs(rolloverCents) > safeMat;
  return {
    ironCurtainCents,
    rolloverCents,
    materialityCents: safeMat,
    clearlyTrivialCents: safeTrivial,
    ironCurtainMaterial,
    rolloverMaterial,
    materialityBreach: ironCurtainMaterial || rolloverMaterial,
    items: rows,
    trivialItems: rows.filter((row) => row.clearlyTrivial),
    evaluation: ironCurtainMaterial || rolloverMaterial
      ? 'MATERIAL_UNADJUSTED_DIFFERENCES'
      : 'PASS_UNADJUSTED_DIFFERENCES_IMMATERIAL',
  };
}
