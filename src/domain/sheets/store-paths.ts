/**
 * Hardened filesystem path resolution, revision history pruning, index persistence,
 * and unknown-field-preserving merges for Custom Workpaper Sheets.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertInsideRoot,
  ensureSafeDir,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../../core/index.ts';
import {
  SHEET_LIMITS,
  assertSafeSheetId,
  assertSchemaVersionV1,
  assertWpRef,
} from './limits.ts';
import type { CustomSheet, SheetCell, SheetIndexEntry } from './types.ts';

const REV_PAD_WIDTH = 6;

/** Compute SHA-256 hex digest of UTF-8 text. */
export function sha256Utf8(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Resolve and create clients/<clientId>/Workpapers/sheets safely inside dataDir. */
export function resolveSheetsDir(dataDir: string, clientId: string): string {
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  const root = ensureSafeDir(dataDir);
  const rel = join('clients', safeClient, 'Workpapers', 'sheets');
  const target = assertInsideRoot(root, rel);
  return ensureSafeDir(target);
}

/** Resolve clients/<clientId>/Workpapers/sheets/<wpRef>.json inside dataDir. */
export function resolveSheetFilePath(dataDir: string, clientId: string, wpRef: string): string {
  const safeRef = assertWpRef(wpRef);
  const dir = resolveSheetsDir(dataDir, clientId);
  return assertInsideRoot(dir, `${safeRef}.json`);
}

/** Resolve <dataDir>/firm-templates/<templateId>.json safely inside dataDir. */
export function resolveFirmTemplatePath(dataDir: string, templateId: string): string {
  const safeId = assertSafeSheetId(templateId, 'templateId');
  const root = ensureSafeDir(dataDir);
  const dir = ensureSafeDir(assertInsideRoot(root, 'firm-templates'));
  return assertInsideRoot(dir, `${safeId}.json`);
}

/** Load and validate the client's sheet index (returns [] if not yet created). */
export function loadSheetIndex(sheetsDir: string): SheetIndexEntry[] {
  const idxPath = assertInsideRoot(sheetsDir, 'index.json');
  if (!existsSync(idxPath)) return [];
  const parsed = parseJsonSafe(readBoundedUtf8(idxPath));
  if (!Array.isArray(parsed)) fail('INVALID_INPUT', 'Corrupted sheets index.json');
  return parsed as SheetIndexEntry[];
}

/** Atomically write the client's sheet index sorted by wpRef. */
export function saveSheetIndex(sheetsDir: string, entries: readonly SheetIndexEntry[]): void {
  const idxPath = assertInsideRoot(sheetsDir, 'index.json');
  const sorted = [...entries].sort((a, b) => a.wpRef.localeCompare(b.wpRef));
  writeJsonAtomic(idxPath, sorted);
}

/** Snapshot prior sheet revision into .history/<wpRef>/r00000N.json and prune to 20. */
export function snapshotHistory(sheetsDir: string, prev: CustomSheet): void {
  const histDir = ensureSafeDir(assertInsideRoot(sheetsDir, join('.history', prev.wpRef)));
  const revName = `r${String(prev.revision).padStart(REV_PAD_WIDTH, '0')}.json`;
  writeJsonAtomic(assertInsideRoot(histDir, revName), prev);
  const files = readdirSync(histDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const excess = files.length - SHEET_LIMITS.MAX_HISTORY_REVISIONS;
  for (let i = 0; i < excess; i++) {
    const oldest = files[i];
    if (oldest !== undefined) unlinkSync(assertInsideRoot(histDir, oldest));
  }
}

/** Read and validate a sheet file from disk, preserving all unknown fields (WP-CS-12). */
export function readSheetFromDisk(filePath: string): { readonly sheet: CustomSheet; readonly sha256: string } {
  if (!existsSync(filePath)) fail('SHEET_NOT_FOUND', `Custom sheet not found at ${filePath}`);
  const raw = readBoundedUtf8(filePath, SHEET_LIMITS.MAX_SHEET_BYTES);
  const parsed = parseJsonSafe(raw);
  if (parsed === null || typeof parsed !== 'object') {
    fail('INVALID_INPUT', 'Corrupted custom sheet JSON');
  }
  const obj = parsed as Record<string, unknown>;
  assertSchemaVersionV1(obj['schemaVersion']);
  if (obj['kind'] !== 'sovereign.workpapers.custom-sheet') {
    fail('INVALID_INPUT', 'Unexpected custom sheet kind');
  }
  return { sheet: obj as CustomSheet, sha256: sha256Utf8(raw) };
}

/** Merge updated sheet fields into original loaded object to preserve unknown fields (WP-CS-12). */
export function mergePreservingUnknown(original: CustomSheet, updated: CustomSheet): CustomSheet {
  const origCells = new Map(Object.entries(original.cells));
  const entries: [string, SheetCell][] = Object.entries(updated.cells).map(([key, cell]) => {
    const prev = origCells.get(key);
    return [key, prev !== undefined ? { ...prev, ...cell } : { ...cell }];
  });
  return {
    ...original,
    ...updated,
    cells: Object.fromEntries(entries),
    review: { ...original.review, ...updated.review },
  };
}

/** Allocate next sequential WP-CUST-NN reference for a client. */
export function allocateNextWpRef(entries: readonly SheetIndexEntry[]): string {
  let maxNum = 0;
  for (const e of entries) {
    const num = Number(e.wpRef.replace('WP-CUST-', ''));
    if (Number.isSafeInteger(num) && num > maxNum) maxNum = num;
  }
  return `WP-CUST-${String(maxNum + 1).padStart(2, '0')}`;
}
