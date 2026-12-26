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
} from '../../core/index.ts';
import { appendAuditEntry } from '../audit.ts';
import { saveStore, type SheetAccess } from '../store.ts';
import { SHEET_LIMITS, assertSheetTitle, assertWpRef } from './limits.ts';
import { assertSheetUnlocked } from './review.ts';
import { gateAccess, recalcWorkbook } from './store-recalc.ts';
import { persistEditedSheet, writeAndIndexSheet } from './store-save.ts';
import {
  allocateNextWpRef,
  loadSheetIndex,
  readSheetFromDisk,
  resolveSheetFilePath,
  resolveSheetsDir,
  saveSheetIndex,
} from './store-paths.ts';
import type {
  CreateSheetInput,
  CustomSheet,
  PrintSettings,
  SheetCell,
  SheetIndexEntry,
  SheetRecord,
} from './types.ts';

export { recalcWorkbook };

/** SaveSheetOptions contract definition. */
export interface SaveSheetOptions {
  readonly expectedRevision: number;
  readonly allowLockedReviewMutation?: boolean;
  readonly auditAction?: string;
}

const DEFAULT_GRID_ROWS = 60;
const DEFAULT_GRID_COLS = 16;
const DEFAULT_PRINT: PrintSettings = {
  orientation: 'portrait',
  paper: 'letter',
  fitToWidth: true,
  showFormulas: false,
  showTickmarks: true,
  showNotes: true,
  headerLines: [],
};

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
  return persistEditedSheet(ctx, {
    safeClient, safeRef, title, current, updated, sheetsDir, filePath, entries, action: opts.auditAction ?? 'SHEET_SAVED',
  });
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

