/**
 * Normalize an untrusted forensic scan bundle (JSON) plus optional GL/TB file overlays.
 */
import { fail, parseJsonSafe, readBoundedUtf8 } from '../../core/index.ts';
import { importTrialBalanceText } from '../tb-import.ts';
import type { TrialBalanceAccount } from '../tick-types.ts';
import { resolveForensicConfig, type ForensicConfigPatch } from './config.ts';
import { importGeneralLedgerText } from './gl-import.ts';
import type {
  FixedAssetScheduleInput,
  ForensicGlLine,
  ForensicScanInput,
  PriorReturnTieOutInput,
  RetainedEarningsInput,
} from './types.ts';

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('INVALID_INPUT', label + ' must be an object');
  return raw as Record<string, unknown>;
}

function optionalInt(rec: Record<string, unknown>, key: string): number | undefined {
  const v = rec[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) fail('INVALID_INPUT', key + ' must be a safe integer');
  return v;
}

function requireInt(rec: Record<string, unknown>, key: string): number {
  const v = optionalInt(rec, key);
  if (v === undefined) fail('INVALID_INPUT', 'Missing integer field ' + key);
  return v;
}

function parseFa(raw: unknown): FixedAssetScheduleInput | null {
  if (raw === undefined || raw === null) return null;
  const rec = asRecord(raw, 'fixedAssetSchedule');
  return {
    beginningCostCents: requireInt(rec, 'beginningCostCents'),
    beginningAccumDepCents: requireInt(rec, 'beginningAccumDepCents'),
    additionsCents: requireInt(rec, 'additionsCents'),
    disposalsCostCents: requireInt(rec, 'disposalsCostCents'),
    disposalsAccumDepCents: requireInt(rec, 'disposalsAccumDepCents'),
    depreciationCents: requireInt(rec, 'depreciationCents'),
    endingCostCents: requireInt(rec, 'endingCostCents'),
    endingAccumDepCents: requireInt(rec, 'endingAccumDepCents'),
  };
}

function parseRe(raw: unknown): RetainedEarningsInput | null {
  if (raw === undefined || raw === null) return null;
  const rec = asRecord(raw, 'retainedEarnings');
  return {
    priorEndingRetainedEarningsCents: requireInt(rec, 'priorEndingRetainedEarningsCents'),
    priorNetIncomeCents: requireInt(rec, 'priorNetIncomeCents'),
    distributionsCents: requireInt(rec, 'distributionsCents'),
    currentBeginningRetainedEarningsCents: requireInt(rec, 'currentBeginningRetainedEarningsCents'),
  };
}

function parsePriorReturn(raw: unknown): PriorReturnTieOutInput | null {
  if (raw === undefined || raw === null) return null;
  const rec = asRecord(raw, 'priorReturn');
  return {
    endingRetainedEarningsCents: optionalInt(rec, 'endingRetainedEarningsCents') ?? null,
    fixedAssetCostCents: optionalInt(rec, 'fixedAssetCostCents') ?? null,
    accumDepCents: optionalInt(rec, 'accumDepCents') ?? null,
  };
}

function parseConfigPatch(raw: unknown): ForensicConfigPatch {
  if (raw === undefined || raw === null) return {};
  const rec = asRecord(raw, 'config');
  const patch: Record<string, number | string> = {};
  for (const key of [
    'roundingToleranceCents',
    'minDollarVarianceCents',
    'minPercentVarianceBps',
    'deMinimisCapitalizationCents',
    'deMinimisCapitalizationHighCents',
    'stalePayrollDays',
  ]) {
    const v = optionalInt(rec, key);
    if (v !== undefined) patch[key] = v;
  }
  if (typeof rec['asOfDate'] === 'string') patch['asOfDate'] = rec['asOfDate'];
  if (typeof rec['periodStart'] === 'string') patch['periodStart'] = rec['periodStart'];
  return patch;
}

function tbFromUnknown(raw: unknown): TrialBalanceAccount[] {
  if (raw === undefined || raw === null) return [];
  return importTrialBalanceText(JSON.stringify(raw));
}

function glFromUnknown(raw: unknown): ForensicGlLine[] {
  if (raw === undefined || raw === null) return [];
  return importGeneralLedgerText(JSON.stringify(raw));
}

function currentTbOf(rec: Record<string, unknown>, overlays: BundleOverlays): TrialBalanceAccount[] {
  const currentTb = overlays.tbText !== undefined ? importTrialBalanceText(overlays.tbText) : tbFromUnknown(rec['currentTb']);
  if (currentTb.length === 0) fail('INVALID_INPUT', 'Forensic scan requires a current trial balance');
  return currentTb;
}

function priorTbOf(rec: Record<string, unknown>, overlays: BundleOverlays): TrialBalanceAccount[] {
  return overlays.priorTbText !== undefined ? importTrialBalanceText(overlays.priorTbText) : tbFromUnknown(rec['priorTb']);
}

function glOf(rec: Record<string, unknown>, overlays: BundleOverlays): ForensicGlLine[] {
  return overlays.glText !== undefined ? importGeneralLedgerText(overlays.glText) : glFromUnknown(rec['gl']);
}

/** Overlay files and CLI threshold flags onto a parsed bundle object. */
export interface BundleOverlays {
  readonly glText?: string;
  readonly tbText?: string;
  readonly priorTbText?: string;
  readonly configPatch?: ForensicConfigPatch;
}

/** Parse a forensic scan JSON bundle and optional GL/TB overlays. */
export function parseForensicBundle(raw: unknown, overlays: BundleOverlays = {}): ForensicScanInput {
  const rec = asRecord(raw, 'forensic bundle');
  const asOfDate = typeof rec['asOfDate'] === 'string' ? rec['asOfDate'] : '2026-12-31';
  const periodStart = typeof rec['periodStart'] === 'string' ? rec['periodStart'] : asOfDate.slice(0, 4) + '-01-01';
  const sourceErp = typeof rec['sourceErp'] === 'string' ? rec['sourceErp'] : 'GENERIC';
  const patch = { ...parseConfigPatch(rec['config']), ...overlays.configPatch };
  const config = resolveForensicConfig(asOfDate, periodStart, patch);
  return {
    asOfDate: config.asOfDate,
    periodStart: config.periodStart,
    sourceErp,
    currentTb: currentTbOf(rec, overlays),
    priorTb: priorTbOf(rec, overlays),
    gl: glOf(rec, overlays),
    fixedAssetSchedule: parseFa(rec['fixedAssetSchedule']),
    retainedEarnings: parseRe(rec['retainedEarnings']),
    priorReturn: parsePriorReturn(rec['priorReturn']),
    config,
  };
}

/** Load a forensic bundle JSON file from disk. */
export function loadForensicBundleFile(path: string, overlays: BundleOverlays = {}): ForensicScanInput {
  return parseForensicBundle(parseJsonSafe(readBoundedUtf8(path)), overlays);
}
