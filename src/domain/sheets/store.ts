/**
 * Custom Workpaper Sheet persistence, ACL/RBAC enforcement, optimistic concurrency,
 * atomic writes, audit logging, workbook recalc, and firm-template export.
 */
import { existsSync, renameSync } from 'node:fs';
import {
  assertIsoDate,
  assertInsideRoot,
  ensureSafeDir,
  fail,
  writeJsonAtomic,
} from '../../core/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type WorkpapersAction,
} from '../../module-contract/index.ts';
import { appendAuditEntry } from '../audit.ts';
import { getClientBooks, saveStore } from '../store.ts';
import { evaluateWorkbook } from './formula/graph.ts';
import { buildSheetDataContext } from './formula/sovereign-tb.ts';
import { SHEET_LIMITS, assertSafeSheetId, assertSheetTitle, assertWpRef } from './limits.ts';
import { assertSheetUnlocked, clearTicksForEditedCells } from './review.ts';
import {
  allocateNextWpRef,
  loadSheetIndex,
  mergePreservingUnknown,
  readSheetFromDisk,
  resolveSheetFilePath,
  resolveSheetsDir,
  saveSheetIndex,
  sha256Utf8,
  snapshotHistory,
} from './store-paths.ts';
import type {
  CreateSheetInput,
  CustomSheet,
  EvaluatedWorkbook,
  PrintSettings,
  SheetAccess,
  SheetCell,
  SheetIndexEntry,
  SheetRecord,
} from './types.ts';

/** SaveSheetOptions contract definition. */
export interface SaveSheetOptions {
  readonly expectedRevision: number;
  readonly allowLockedReviewMutation?: boolean;
  readonly auditAction?: string;
}

const DEFAULT_GRID_ROWS = 60;
const DEFAULT_GRID_COLS = 16;
const MAX_CLEARED_DETAIL_LEN = 200;

const DEFAULT_PRINT: PrintSettings = {
  orientation: 'portrait',
  paper: 'letter',
  fitToWidth: true,
  showFormulas: false,
  showTickmarks: true,
  showNotes: true,
  headerLines: [],
};

function gateAccess(ctx: SheetAccess, clientId: string, action: WorkpapersAction): string {
  assertWorkpapersActionAllowed(ctx.seat.role, action);
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  return safeClient;
}

function assertCellCount(cells: Readonly<Record<string, SheetCell>>): void {
  if (Object.keys(cells).length > SHEET_LIMITS.MAX_NON_BLANK_CELLS) {
    fail('SHEET_LIMIT', 'Sheet exceeds max non-blank cells');
  }
}

function assertUniqueTitle(entries: readonly SheetIndexEntry[], title: string, ignoreRef?: string): void {
  const conflict = entries.find((e) => e.wpRef !== ignoreRef && e.title.toLowerCase() === title.toLowerCase());
  if (conflict !== undefined) {
    fail('SHEET_DUPLICATE_TITLE', 'Sheet title "' + title + '" already exists as ' + conflict.wpRef);
  }
}

function writeAndIndexSheet(
  sheetsDir: string,
  filePath: string,
  sheet: CustomSheet,
  entries: readonly SheetIndexEntry[],
): string {
  const serialized = JSON.stringify(sheet, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > SHEET_LIMITS.MAX_SHEET_BYTES) {
    fail('SHEET_LIMIT', 'Serialized sheet exceeds 8 MiB limit');
  }
  writeJsonAtomic(filePath, sheet);
  const sha256 = sha256Utf8(serialized);
  const entry: SheetIndexEntry = {
    wpRef: sheet.wpRef,
    title: sheet.title,
    periodEnd: sheet.periodEnd,
    revision: sheet.revision,
    sha256,
    updatedAtUtc: sheet.provenance.updatedAtUtc,
  };
  saveSheetIndex(sheetsDir, [...entries.filter((e) => e.wpRef !== sheet.wpRef), entry]);
  return sha256;
}

function buildInitialSheet(ctx: SheetAccess, input: CreateSheetInput, wpRef: string, safeClient: string): CustomSheet {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0',
    kind: 'sovereign.workpapers.custom-sheet',
    wpRef,
    clientId: safeClient,
    title: assertSheetTitle(input.title),
    periodEnd: assertIsoDate(input.periodEnd, 'periodEnd'),
    revision: 1,
    grid: { rowCount: DEFAULT_GRID_ROWS, colCount: DEFAULT_GRID_COLS, frozenRows: 1, frozenCols: 0 },
    cells: input.cells ?? {},
    columns: input.columns ?? {},
    rows: input.rows ?? {},
    review: { tickmarks: {}, notes: [], signOffs: {}, lockedAfterPartnerSignOff: true },
    tieBindings: input.tieBindings ?? [],
    ajeMappings: [],
    print: { ...DEFAULT_PRINT, ...(input.print ?? {}) },
    provenance: {
      createdBySeatId: ctx.seat.seatId,
      createdAtUtc: now,
      updatedBySeatId: ctx.seat.seatId,
      updatedAtUtc: now,
      ...(input.templateId !== undefined ? { templateId: input.templateId } : {}),
    },
  };
}

/** List all custom sheets for an authorized client. */
export function listSheets(ctx: SheetAccess, clientId: string): readonly SheetIndexEntry[] {
  const safeClient = gateAccess(ctx, clientId, 'view_workpapers');
  return loadSheetIndex(resolveSheetsDir(ctx.dataDir, safeClient));
}

/** Create a new custom sheet atomically and append a SHA-256 audit entry. */
export function createSheet(ctx: SheetAccess, input: CreateSheetInput): SheetRecord {
  const safeClient = gateAccess(ctx, input.clientId, 'edit_schedules');
  const sheetsDir = resolveSheetsDir(ctx.dataDir, safeClient);
  const entries = loadSheetIndex(sheetsDir);
  if (entries.length >= SHEET_LIMITS.MAX_SHEETS_PER_CLIENT) fail('SHEET_LIMIT', 'Client reached max sheets');
  const title = assertSheetTitle(input.title);
  assertUniqueTitle(entries, title);
  const wpRef = input.wpRef !== undefined ? assertWpRef(input.wpRef) : allocateNextWpRef(entries);
  const filePath = resolveSheetFilePath(ctx.dataDir, safeClient, wpRef);
  if (existsSync(filePath)) fail('SHEET_CONFLICT', 'Sheet "' + wpRef + '" already exists');
  assertCellCount(input.cells ?? {});
  const sheet = buildInitialSheet(ctx, input, wpRef, safeClient);
  const sha256 = writeAndIndexSheet(sheetsDir, filePath, sheet, entries);
  appendAuditEntry(ctx.store.auditLog, {
    seatId: ctx.seat.seatId,
    action: 'SHEET_CREATED',
    clientId: safeClient,
    sha256,
    detail: 'Created ' + wpRef + ' ("' + title + '")',
  });
  saveStore(ctx.dataDir, ctx.store);
  return { sheet, sha256, filePath };
}

/** Load an existing custom sheet with ACL and schema validation. */
export function loadSheet(ctx: SheetAccess, clientId: string, wpRef: string): SheetRecord {
  const safeClient = gateAccess(ctx, clientId, 'view_workpapers');
  const filePath = resolveSheetFilePath(ctx.dataDir, safeClient, wpRef);
  const { sheet, sha256 } = readSheetFromDisk(filePath);
  return { sheet, sha256, filePath };
}

function recordSaveAudit(
  ctx: SheetAccess,
  safeClient: string,
  meta: { wpRef: string; revision: number; sha256: string; clearedCells: readonly string[]; action: string },
): void {
  if (meta.clearedCells.length > 0) {
    appendAuditEntry(ctx.store.auditLog, {
      seatId: ctx.seat.seatId,
      action: 'SHEET_TICKS_CLEARED',
      clientId: safeClient,
      sha256: meta.sha256,
      detail: 'Cleared ticks on ' + meta.wpRef + ' cells: ' + meta.clearedCells.join(',').slice(0, MAX_CLEARED_DETAIL_LEN),
    });
  }
  appendAuditEntry(ctx.store.auditLog, {
    seatId: ctx.seat.seatId,
    action: meta.action,
    clientId: safeClient,
    sha256: meta.sha256,
    detail: 'Saved ' + meta.wpRef + ' rev ' + String(meta.revision),
  });
  saveStore(ctx.dataDir, ctx.store);
}

/** Save an updated custom sheet with optimistic revision lock, tick-clearing, history, and audit. */
export function saveSheet(
  ctx: SheetAccess,
  clientId: string,
  updated: CustomSheet,
  expectedRevisionOrOpts: number | SaveSheetOptions,
): SheetRecord {
  const opts: SaveSheetOptions =
    typeof expectedRevisionOrOpts === 'number' ? { expectedRevision: expectedRevisionOrOpts } : expectedRevisionOrOpts;
  const safeClient = gateAccess(ctx, clientId, 'edit_schedules');
  const safeRef = assertWpRef(updated.wpRef);
  const title = assertSheetTitle(updated.title);
  assertCellCount(updated.cells);
  const sheetsDir = resolveSheetsDir(ctx.dataDir, safeClient);
  const filePath = resolveSheetFilePath(ctx.dataDir, safeClient, safeRef);
  const { sheet: current } = readSheetFromDisk(filePath);
  if (current.revision !== opts.expectedRevision) fail('SHEET_CONFLICT', 'Revision conflict');
  if (!opts.allowLockedReviewMutation) assertSheetUnlocked(current);
  const entries = loadSheetIndex(sheetsDir);
  assertUniqueTitle(entries, title, safeRef);
  const { review, clearedCells } = clearTicksForEditedCells(current.cells, updated.cells, updated.review);
  const now = new Date().toISOString();
  const nextSheet = mergePreservingUnknown(current, {
    ...updated,
    clientId: safeClient,
    wpRef: safeRef,
    title,
    revision: current.revision + 1,
    review,
    provenance: { ...current.provenance, ...updated.provenance, updatedBySeatId: ctx.seat.seatId, updatedAtUtc: now },
  });
  snapshotHistory(sheetsDir, current);
  const sha256 = writeAndIndexSheet(sheetsDir, filePath, nextSheet, entries);
  recordSaveAudit(ctx, safeClient, {
    wpRef: safeRef,
    revision: nextSheet.revision,
    sha256,
    clearedCells,
    action: opts.auditAction ?? 'SHEET_SAVED',
  });
  return { sheet: nextSheet, sha256, filePath };
}

/** Soft-delete a sheet by moving it to sheets/.trash/ (recoverable & audited). */
export function deleteSheet(ctx: SheetAccess, clientId: string, wpRef: string): void {
  const safeClient = gateAccess(ctx, clientId, 'edit_schedules');
  const safeRef = assertWpRef(wpRef);
  const sheetsDir = resolveSheetsDir(ctx.dataDir, safeClient);
  const filePath = resolveSheetFilePath(ctx.dataDir, safeClient, safeRef);
  const { sheet, sha256 } = readSheetFromDisk(filePath);
  assertSheetUnlocked(sheet);
  const trashDir = ensureSafeDir(assertInsideRoot(sheetsDir, '.trash'));
  renameSync(filePath, assertInsideRoot(trashDir, safeRef + '-r' + String(sheet.revision) + '.json'));
  saveSheetIndex(sheetsDir, loadSheetIndex(sheetsDir).filter((e) => e.wpRef !== safeRef));
  appendAuditEntry(ctx.store.auditLog, {
    seatId: ctx.seat.seatId,
    action: 'SHEET_DELETED',
    clientId: safeClient,
    sha256,
    detail: 'Moved ' + safeRef + ' to .trash',
  });
  saveStore(ctx.dataDir, ctx.store);
}

/** Recalculate a client's workbook deterministically using only that client's ClientBooks (D1). */
export function recalcWorkbook(
  ctx: SheetAccess,
  clientId: string,
  wpRef: string,
  timeBudgetMs?: number,
): EvaluatedWorkbook {
  const safeClient = gateAccess(ctx, clientId, 'view_workpapers');
  const safeRef = assertWpRef(wpRef);
  const entries = loadSheetIndex(resolveSheetsDir(ctx.dataDir, safeClient));
  if (!entries.some((e) => e.wpRef === safeRef)) fail('SHEET_NOT_FOUND', 'Custom sheet not found');
  const sheets = entries.map((e) => readSheetFromDisk(resolveSheetFilePath(ctx.dataDir, safeClient, e.wpRef)).sheet);
  return evaluateWorkbook(sheets, safeRef, buildSheetDataContext(getClientBooks(ctx.store, safeClient)), timeBudgetMs);
}

