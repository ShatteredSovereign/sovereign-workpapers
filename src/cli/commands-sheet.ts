/**
 * CLI handlers for Custom Workpaper Sheets (sheet-* commands).
 */
import { resolve } from 'node:path';
import { fail, readBoundedUtf8, writeTextAtomic } from '../core/index.ts';
import {
  applyCellTickmark,
  applySheetSignOff,
  assertSafeCellKey,
  createSheet,
  createSheetFromTemplate,
  exportSheetToDelimited,
  importDelimitedToCells,
  listSheets,
  loadSheet,
  parseDecimalToFixed8,
  recalcWorkbook,
  reconcileClientCustomSheets,
  saveFirmTemplate,
  saveSheet,
  type SheetAccess,
  type SheetCell,
} from '../domain/sheets/index.ts';
import { loadStore } from '../domain/index.ts';
import type { ReviewTier } from '../module-contract/index.ts';
import { parseSeatFromFlags, requireSheetFlag } from './commands-client-books.ts';
import { parseNonNegIntFlag } from './flags.ts';

const VALID_TIERS: ReadonlySet<string> = new Set(['preparer', 'reviewer', 'partner']);

function buildAccess(flags: ReadonlyMap<string, string>, dataDir: string): SheetAccess {
  return { dataDir, seat: parseSeatFromFlags(flags), store: loadStore(dataDir) };
}

function classifyCellInput(raw: string): SheetCell {
  const trimmed = raw.trim();
  if (trimmed === '') return { input: '', kind: 'blank' };
  if (trimmed.startsWith('=')) return { input: trimmed, kind: 'formula' };
  const upper = trimmed.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE') return { input: upper, kind: 'boolean' };
  if (parseDecimalToFixed8(trimmed) !== null) return { input: trimmed, kind: 'number' };
  return { input: raw, kind: 'text' };
}

/** Create a new custom workpaper sheet for a client. */
export function cmdSheetNew(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const periodEnd = flags.get('period') ?? '2026-12-31';
  const wpRef = flags.get('ref');
  const templateId = flags.get('template');
  const titleFlag = flags.get('title');
  const rec =
    templateId !== undefined
      ? createSheetFromTemplate(ctx, {
          clientId,
          templateId,
          periodEnd,
          ...(titleFlag !== undefined ? { title: titleFlag } : {}),
          ...(wpRef !== undefined ? { wpRef } : {}),
        })
      : createSheet(ctx, {
          clientId,
          title: titleFlag ?? 'Custom Schedule',
          periodEnd,
          ...(wpRef !== undefined ? { wpRef } : {}),
        });
  return { wpRef: rec.sheet.wpRef, title: rec.sheet.title, revision: rec.sheet.revision, sha256: rec.sha256 };
}

/** List custom sheets for a client. */
export function cmdSheetList(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  return { clientId, sheets: listSheets(ctx, clientId) };
}

/** Set one cell input on a custom sheet and save atomically. */
export function cmdSheetSet(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const cellKey = assertSafeCellKey(requireSheetFlag(flags, 'cell'));
  const input = flags.get('input') ?? '';
  const loaded = loadSheet(ctx, clientId, wpRef);
  const nextCells = { ...loaded.sheet.cells, [cellKey]: classifyCellInput(input) };
  const saved = saveSheet(ctx, clientId, { ...loaded.sheet, cells: nextCells }, loaded.sheet.revision);
  return { wpRef: saved.sheet.wpRef, cell: cellKey, revision: saved.sheet.revision, sha256: saved.sha256 };
}

/** Deterministically recalculate a sheet (and cross-sheet workbook) and return results. */
export function cmdSheetCalc(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const evalRes = recalcWorkbook(ctx, clientId, wpRef);
  return {
    wpRef: evalRes.targetWpRef,
    incomplete: evalRes.incomplete,
    evalSteps: evalRes.evalSteps,
    cachedResults: evalRes.cachedResults,
    ties: evalRes.ties,
  };
}

/** Add a role-gated CPA review tickmark on a cell. */
export function cmdSheetTick(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const cell = requireSheetFlag(flags, 'cell');
  const tier = requireSheetFlag(flags, 'tier');
  if (!VALID_TIERS.has(tier)) fail('INVALID_INPUT', `Unknown review tier "${tier}"`);
  const symbol = flags.get('symbol');
  const loaded = loadSheet(ctx, clientId, wpRef);
  const ticked = applyCellTickmark(loaded.sheet, ctx.seat, {
    cell,
    tier: tier as ReviewTier,
    ...(symbol !== undefined ? { symbol } : {}),
  });
  const saved = saveSheet(ctx, clientId, ticked, { expectedRevision: loaded.sheet.revision, auditAction: 'SHEET_TICKED' });
  return { wpRef: saved.sheet.wpRef, cell: assertSafeCellKey(cell), tier, revision: saved.sheet.revision };
}

/** Sign off a sheet at the preparer, reviewer, or partner tier. */
export function cmdSheetSignOff(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const tier = requireSheetFlag(flags, 'tier');
  if (!VALID_TIERS.has(tier)) fail('INVALID_INPUT', `Unknown review tier "${tier}"`);
  const loaded = loadSheet(ctx, clientId, wpRef);
  const signed = applySheetSignOff(loaded.sheet, ctx.seat, {
    tier: tier as ReviewTier,
    sheetSha256: loaded.sha256,
  });
  const saved = saveSheet(ctx, clientId, signed, {
    expectedRevision: loaded.sheet.revision,
    allowLockedReviewMutation: tier === 'partner',
    auditAction: 'SHEET_SIGNED_OFF',
  });
  return { wpRef: saved.sheet.wpRef, tier, revision: saved.sheet.revision, sheetSha256: loaded.sha256 };
}

/** Import a CSV or TSV file into a new custom sheet (formula-aware). */
export function cmdSheetImport(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const filePath = requireSheetFlag(flags, 'file');
  const delim = filePath.toLowerCase().endsWith('.tsv') ? '	' : ',';
  const raw = readBoundedUtf8(filePath);
  const { cells, report } = importDelimitedToCells(raw, delim);
  const rec = createSheet(ctx, {
    clientId,
    title: flags.get('title') ?? 'Imported Sheet',
    periodEnd: flags.get('period') ?? '2026-12-31',
    cells,
  });
  return { wpRef: rec.sheet.wpRef, title: rec.sheet.title, revision: rec.sheet.revision, report };
}

/** Export a custom sheet to CSV or TSV (clean numbers, safe text, opt-in formulas). */
export function cmdSheetExport(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const format = (flags.get('format') ?? 'csv').toLowerCase();
  const loaded = loadSheet(ctx, clientId, wpRef);
  const evaluated = recalcWorkbook(ctx, clientId, wpRef);
  const content =
    format === 'json'
      ? JSON.stringify({ sheet: loaded.sheet, cachedResults: evaluated.cachedResults }, null, 2)
      : exportSheetToDelimited(loaded.sheet, evaluated, {
          formulas: flags.has('formulas'),
          unsafeKeepFormulas: flags.has('unsafe-keep-formulas'),
          delimiter: format === 'tsv' ? '	' : ',',
        });
  const outPath = flags.get('out');
  if (outPath !== undefined) writeTextAtomic(resolve(outPath), content);
  return { wpRef, format, outPath: outPath ?? null, bytes: Buffer.byteLength(content, 'utf8'), content };
}

/** Run Tick-and-Tie reconciliation across all custom sheets for a client. */
export function cmdSheetTie(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const matRaw = flags.get('materiality-cents');
  const mat = matRaw !== undefined ? parseNonNegIntFlag(matRaw, 'materiality-cents') : undefined;
  return reconcileClientCustomSheets(ctx, clientId, mat);
}

/** Save a client sheet as a reusable Firm Template (strips client numeric values & review data). */
export function cmdSheetSaveTemplate(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const templateId = requireSheetFlag(flags, 'template-id');
  const saved = saveFirmTemplate(ctx, clientId, wpRef, templateId);
  return { templateId: saved.template.templateId, filePath: saved.filePath };
}

type SheetCommandHandler = (flags: ReadonlyMap<string, string>, dataDir: string) => unknown;

/** Custom Sheet CLI commands (Phase 1/2), spread into the main command table. */
export const SHEET_COMMANDS: readonly (readonly [string, SheetCommandHandler])[] = [
  ['sheet-new', (f, d) => cmdSheetNew(f, d)],
  ['sheet-create', (f, d) => cmdSheetNew(f, d)],
  ['sheet-list', (f, d) => cmdSheetList(f, d)],
  ['sheet-set', (f, d) => cmdSheetSet(f, d)],
  ['sheet-set-cell', (f, d) => cmdSheetSet(f, d)],
  ['sheet-calc', (f, d) => cmdSheetCalc(f, d)],
  ['sheet-recalc', (f, d) => cmdSheetCalc(f, d)],
  ['sheet-tick', (f, d) => cmdSheetTick(f, d)],
  ['sheet-tickmark', (f, d) => cmdSheetTick(f, d)],
  ['sheet-signoff', (f, d) => cmdSheetSignOff(f, d)],
  ['sheet-import', (f, d) => cmdSheetImport(f, d)],
  ['sheet-import-csv', (f, d) => cmdSheetImport(f, d)],
  ['sheet-export', (f, d) => cmdSheetExport(f, d)],
  ['sheet-export-csv', (f, d) => cmdSheetExport(f, d)],
  ['sheet-tie', (f, d) => cmdSheetTie(f, d)],
  ['sheet-save-template', (f, d) => cmdSheetSaveTemplate(f, d)],
];
