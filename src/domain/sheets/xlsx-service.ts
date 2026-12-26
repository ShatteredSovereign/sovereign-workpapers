/**
 * Custom Sheet .xlsx import/export orchestration with RBAC, Client ACL, provenance, and audit.
 */
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { assertIsoDate, fail } from '../../core/index.ts';
import { assertClientAclAllowed, assertWorkpapersActionAllowed } from '../../module-contract/index.ts';
import { appendAuditEntry } from '../audit.ts';
import { saveStore } from '../store.ts';
import { readXlsxWorkbook, type ImportedXlsxSheet, type XlsxImportReport } from './io/xlsx-reader.ts';
import { writeXlsxWorkbook, type XlsxExportOptions } from './io/xlsx-writer.ts';
import { assertSafeSheetId } from './limits.ts';
import { createSheet, listSheets, loadSheet, recalcWorkbook, saveSheet } from './store.ts';
import type { SheetAccess } from '../store.ts';
import type { CustomSheet, SheetRecord } from './types.ts';

/** Options for importing an .xlsx workbook into a client. */
export interface XlsxImportOptions {
  readonly fileName: string;
  readonly title?: string;
  readonly periodEnd?: string;
  readonly replaceWpRef?: string;
  readonly expectedRevision?: number;
}

/** Result of an .xlsx import. */
export interface XlsxImportOutcome {
  readonly sheets: readonly { readonly wpRef: string; readonly title: string; readonly revision: number }[];
  readonly report: XlsxImportReport;
}

const DEFAULT_PERIOD = '2026-12-31';

function sha256Bytes(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function safeTitle(raw: string, taken: Set<string>, fallbackIndex: number): string {
  let base = raw.replace(/[!/[\]*?:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);
  if (base === '') base = 'Imported ' + String(fallbackIndex);
  let candidate = base;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) {
    const suffix = ' (' + String(n) + ')';
    candidate = base.slice(0, 31 - suffix.length) + suffix;
    n += 1;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

function importedContent(imported: ImportedXlsxSheet): Pick<CustomSheet, 'cells' | 'columns' | 'rows'> & Record<string, unknown> {
  return {
    cells: imported.cells,
    columns: imported.columns,
    rows: imported.rows,
    ...(imported.mergedCells.length > 0 ? { mergedCells: imported.mergedCells } : {}),
  };
}

function gridFor(imported: ImportedXlsxSheet, current: CustomSheet['grid']): CustomSheet['grid'] {
  return { ...current, rowCount: Math.max(current.rowCount, imported.rowCount), colCount: Math.max(current.colCount, imported.colCount) };
}

interface ImportRun {
  readonly ctx: SheetAccess;
  readonly clientId: string;
  readonly provenance: { readonly fileName: string; readonly sha256: string; readonly format: 'xlsx' };
  readonly periodEnd: string;
  readonly taken: Set<string>;
}

function createImportedSheet(run: ImportRun, imported: ImportedXlsxSheet, title: string): SheetRecord {
  const created = createSheet(run.ctx, {
    clientId: run.clientId,
    title,
    periodEnd: run.periodEnd,
    ...importedContent(imported),
  });
  const withProvenance: CustomSheet = {
    ...created.sheet,
    grid: gridFor(imported, created.sheet.grid),
    provenance: { ...created.sheet.provenance, importedFrom: run.provenance },
  };
  return saveSheet(run.ctx, run.clientId, withProvenance, { expectedRevision: created.sheet.revision, auditAction: 'SHEET_IMPORTED' });
}

function replaceImportedSheet(run: ImportRun, imported: ImportedXlsxSheet, wpRef: string, expectedRevision: number): SheetRecord {
  const loaded = loadSheet(run.ctx, run.clientId, wpRef);
  const next: CustomSheet = {
    ...loaded.sheet,
    ...importedContent(imported),
    grid: gridFor(imported, loaded.sheet.grid),
    provenance: { ...loaded.sheet.provenance, importedFrom: run.provenance },
  };
  return saveSheet(run.ctx, run.clientId, next, { expectedRevision, auditAction: 'SHEET_IMPORTED' });
}

function importOneWorksheet(
  run: ImportRun,
  imported: ImportedXlsxSheet,
  index: number,
  opts: XlsxImportOptions,
): SheetRecord {
  if (index === 0 && opts.replaceWpRef !== undefined) {
    if (opts.expectedRevision === undefined) fail('INVALID_INPUT', 'expectedRevision is required to replace a sheet');
    return replaceImportedSheet(run, imported, opts.replaceWpRef, opts.expectedRevision);
  }
  const wanted = index === 0 && opts.title !== undefined ? opts.title : imported.title;
  return createImportedSheet(run, imported, safeTitle(wanted, run.taken, index + 1));
}

function summarize(rec: SheetRecord): { wpRef: string; title: string; revision: number } {
  return { wpRef: rec.sheet.wpRef, title: rec.sheet.title, revision: rec.sheet.revision };
}

/** Import a guarded .xlsx workbook: each worksheet becomes a Custom Sheet (first replaces replaceWpRef when given). */
export function importXlsxWorkbook(ctx: SheetAccess, clientId: string, bytes: Buffer, opts: XlsxImportOptions): XlsxImportOutcome {
  assertWorkpapersActionAllowed(ctx.seat.role, 'edit_schedules');
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  const parsed = readXlsxWorkbook(bytes);
  const run: ImportRun = {
    ctx,
    clientId: safeClient,
    provenance: { fileName: basename(opts.fileName).slice(0, 200), sha256: sha256Bytes(bytes), format: 'xlsx' },
    periodEnd: assertIsoDate(opts.periodEnd ?? DEFAULT_PERIOD, 'periodEnd'),
    taken: new Set(listSheets(ctx, safeClient).map((e) => e.title.toLowerCase())),
  };
  const out = parsed.sheets.map((imported, i) => summarize(importOneWorksheet(run, imported, i, opts)));
  return { sheets: out, report: parsed.report };
}

/** Export a Custom Sheet to .xlsx bytes (view_workpapers + ACL) and audit SHEET_EXPORTED. */
export function exportSheetXlsx(
  ctx: SheetAccess,
  clientId: string,
  wpRef: string,
  opts: XlsxExportOptions = {},
): { readonly bytes: Buffer; readonly fileName: string; readonly sovereignValueCells: number } {
  const loaded = loadSheet(ctx, clientId, wpRef);
  const evaluated = recalcWorkbook(ctx, clientId, wpRef);
  const written = writeXlsxWorkbook(loaded.sheet, evaluated, opts);
  appendAuditEntry(ctx.store.auditLog, {
    seatId: ctx.seat.seatId,
    action: 'SHEET_EXPORTED',
    clientId: loaded.sheet.clientId,
    sha256: sha256Bytes(written.bytes),
    detail: 'Exported ' + loaded.sheet.wpRef + ' to xlsx (' + String(written.bytes.length) + ' bytes)',
  });
  saveStore(ctx.dataDir, ctx.store);
  return { bytes: written.bytes, fileName: loaded.sheet.wpRef + '.xlsx', sovereignValueCells: written.sovereignValueCells };
}
