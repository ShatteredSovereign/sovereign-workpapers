/**
 * Persist an edited custom sheet: tick clearing, sign-off invalidation, history, and audit.
 */
import { appendAuditEntry } from '../audit.ts';
import { saveStore } from '../store.ts';
import { clearTicksForEditedCells, invalidateSignOffsOnCellEdit } from './review.ts';
import { mergePreservingUnknown, sha256Utf8, snapshotHistory, saveSheetIndex } from './store-paths.ts';
import { SHEET_LIMITS } from './limits.ts';
import { fail, writeJsonAtomic } from '../../core/index.ts';
import type { SheetAccess } from '../store.ts';
import type { CustomSheet, SheetIndexEntry, SheetRecord } from './types.ts';

const MAX_CLEARED_DETAIL_LEN = 200;

/** Save-audit metadata for one sheet revision. */
export interface SaveAuditMeta {
  readonly wpRef: string;
  readonly revision: number;
  readonly sha256: string;
  readonly clearedCells: readonly string[];
  readonly signOffsInvalidated: boolean;
  readonly action: string;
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

/** Append tick-clear, sign-off invalidation, and save audit entries. */
export function recordSaveAudit(ctx: SheetAccess, safeClient: string, meta: SaveAuditMeta): void {
  if (meta.clearedCells.length > 0) {
    appendAuditEntry(ctx.store.auditLog, {
      seatId: ctx.seat.seatId,
      action: 'SHEET_TICKS_CLEARED',
      clientId: safeClient,
      sha256: meta.sha256,
      detail: 'Cleared ticks on ' + meta.wpRef + ' cells: ' + meta.clearedCells.join(',').slice(0, MAX_CLEARED_DETAIL_LEN),
    });
  }
  if (meta.signOffsInvalidated) {
    appendAuditEntry(ctx.store.auditLog, {
      seatId: ctx.seat.seatId,
      action: 'SHEET_SIGNOFFS_INVALIDATED',
      clientId: safeClient,
      sha256: meta.sha256,
      detail: 'Cleared preparer/reviewer sign-offs on ' + meta.wpRef + ' after cell edit',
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

/** Persist the next sheet revision after validation gates have already passed. */
export function persistEditedSheet(
  ctx: SheetAccess,
  env: {
    safeClient: string; safeRef: string; title: string; current: CustomSheet; updated: CustomSheet;
    sheetsDir: string; filePath: string; entries: readonly SheetIndexEntry[]; action: string;
  },
): SheetRecord {
  const ticks = clearTicksForEditedCells(env.current.cells, env.updated.cells, env.updated.review);
  const signed = invalidateSignOffsOnCellEdit(env.current.cells, env.updated.cells, ticks.review);
  const now = new Date().toISOString();
  const nextSheet = mergePreservingUnknown(env.current, {
    ...env.updated,
    clientId: env.safeClient,
    wpRef: env.safeRef,
    title: env.title,
    revision: env.current.revision + 1,
    review: signed.review,
    provenance: { ...env.current.provenance, ...env.updated.provenance, updatedBySeatId: ctx.seat.seatId, updatedAtUtc: now },
  });
  snapshotHistory(env.sheetsDir, env.current);
  const sha256 = writeAndIndexSheet(env.sheetsDir, env.filePath, nextSheet, env.entries);
  recordSaveAudit(ctx, env.safeClient, {
    wpRef: env.safeRef, revision: nextSheet.revision, sha256,
    clearedCells: ticks.clearedCells, signOffsInvalidated: signed.invalidated, action: env.action,
  });
  return { sheet: nextSheet, sha256, filePath: env.filePath };
}

export { writeAndIndexSheet };
