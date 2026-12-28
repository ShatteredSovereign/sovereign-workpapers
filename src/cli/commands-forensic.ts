/**
 * CLI handlers for forensic GL cleanup, CPA exception/PBC reports, and approved AJE export.
 */
import { fail, parseJsonSafe, readBoundedUtf8, writeJsonAtomic, writeTextAtomic } from '../core/index.ts';
import {
  approveForensicAjes,
  exportApprovedAjes,
  loadForensicBundleFile,
  parseForensicBundle,
  runForensicScan,
  type ForensicConfigPatch,
  type ForensicScanResult,
  type ProposedForensicAje,
} from '../domain/forensic/index.ts';
import { parseNonNegIntFlag } from './flags.ts';

function requireFlag(flags: ReadonlyMap<string, string>, name: string): string {
  const v = flags.get(name);
  if (v === undefined || v.trim().length === 0) fail('INVALID_INPUT', 'Missing required flag --' + name);
  return v;
}

function configFromFlags(flags: ReadonlyMap<string, string>): ForensicConfigPatch {
  const patch: Record<string, number | string> = {};
  const ints: readonly [string, string][] = [
    ['rounding-tolerance-cents', 'roundingToleranceCents'],
    ['min-dollar-variance-cents', 'minDollarVarianceCents'],
    ['min-percent-variance-bps', 'minPercentVarianceBps'],
    ['de-minimis-cents', 'deMinimisCapitalizationCents'],
    ['de-minimis-high-cents', 'deMinimisCapitalizationHighCents'],
    ['stale-payroll-days', 'stalePayrollDays'],
  ];
  for (const [flag, key] of ints) {
    const raw = flags.get(flag);
    if (raw !== undefined) patch[key] = parseNonNegIntFlag(raw, flag);
  }
  const asOf = flags.get('as-of');
  if (asOf !== undefined) patch['asOfDate'] = asOf;
  const start = flags.get('period-start');
  if (start !== undefined) patch['periodStart'] = start;
  return patch;
}

function scanFromFlags(flags: ReadonlyMap<string, string>): ForensicScanResult {
  const glPath = flags.get('gl');
  const tbPath = flags.get('tb');
  const priorPath = flags.get('prior-tb');
  const overlays = {
    configPatch: configFromFlags(flags),
    ...(glPath === undefined ? {} : { glText: readBoundedUtf8(glPath) }),
    ...(tbPath === undefined ? {} : { tbText: readBoundedUtf8(tbPath) }),
    ...(priorPath === undefined ? {} : { priorTbText: readBoundedUtf8(priorPath) }),
  };
  const inputPath = flags.get('input');
  if (inputPath !== undefined) return runForensicScan(loadForensicBundleFile(inputPath, overlays));
  if (tbPath === undefined) fail('INVALID_INPUT', 'Provide --input bundle JSON or --tb trial balance');
  const asOf = flags.get('as-of') ?? '2026-12-31';
  return runForensicScan(parseForensicBundle({ asOfDate: asOf }, overlays));
}

function maybeWrite(path: string | undefined, value: unknown, text: boolean): void {
  if (path === undefined) return;
  if (text && typeof value === 'string') writeTextAtomic(path, value);
  else writeJsonAtomic(path, value);
}

/** Run forensic scan; JSON by default, human-readable report with --format text. */
export function cmdForensicScan(flags: ReadonlyMap<string, string>): unknown {
  const result = scanFromFlags(flags);
  const format = (flags.get('format') ?? 'json').toLowerCase();
  if (format === 'text') {
    maybeWrite(flags.get('out'), result.reportText, true);
    return result.reportText;
  }
  maybeWrite(flags.get('out'), result, false);
  return result;
}

/** Render the human-readable CPA Exception and PBC report. */
export function cmdForensicReport(flags: ReadonlyMap<string, string>): unknown {
  const next = new Map(flags);
  if (!next.has('format')) next.set('format', 'text');
  return cmdForensicScan(next);
}

function loadScanOrBundle(path: string): { ajes: readonly ProposedForensicAje[] } {
  const parsed = parseJsonSafe(readBoundedUtf8(path));
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>;
    if (rec['schema'] === 'sovereign.workpapers.forensic.v1' && Array.isArray(rec['proposedAjes'])) {
      return { ajes: rec['proposedAjes'] as ProposedForensicAje[] };
    }
  }
  return { ajes: runForensicScan(parseForensicBundle(parsed)).proposedAjes };
}

/** Approve selected proposed AJEs and export sovereign-accounting payloads. */
export function cmdForensicExportAje(flags: ReadonlyMap<string, string>): unknown {
  const loaded = loadScanOrBundle(requireFlag(flags, 'input'));
  const ids = requireFlag(flags, 'approved-ids').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  const seat = requireFlag(flags, 'cpa-seat');
  const approved = approveForensicAjes(loaded.ajes, ids, seat);
  const exported = exportApprovedAjes(approved, seat);
  maybeWrite(flags.get('out'), exported, false);
  return exported;
}
