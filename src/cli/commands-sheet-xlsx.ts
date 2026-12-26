/**
 * CLI handlers for Phase 3 Custom Sheet .xlsx round-trip and balanced AJE export.
 */
import { resolve } from 'node:path';
import { writeJsonAtomic } from '../core/index.ts';
import { exportSheetAje } from '../domain/sheets/aje-export.ts';
import { MAX_XLSX_BYTES, readBoundedBytes, writeBytesAtomic } from '../domain/sheets/io/bytes-io.ts';
import type { SheetAccess } from '../domain/sheets/index.ts';
import { exportSheetXlsx, importXlsxWorkbook } from '../domain/sheets/xlsx-service.ts';
import { loadStore } from '../domain/index.ts';
import { parseSeatFromFlags, requireSheetFlag } from './commands-client-books.ts';
import { parseNonNegIntFlag } from './flags.ts';

function buildAccess(flags: ReadonlyMap<string, string>, dataDir: string): SheetAccess {
  return { dataDir, seat: parseSeatFromFlags(flags), store: loadStore(dataDir) };
}

function optional(flags: ReadonlyMap<string, string>, key: string): string | undefined {
  const v = flags.get(key);
  return v === undefined || v.trim() === '' ? undefined : v;
}

/** swp sheet-import-xlsx --client <id> --file <path.xlsx> [--title <t>] [--period YYYY-MM-DD] [--replace WP-CUST-01 --expected-revision N] */
export function cmdSheetImportXlsx(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const filePath = resolve(requireSheetFlag(flags, 'file'));
  const bytes = readBoundedBytes(filePath, MAX_XLSX_BYTES);
  const replace = optional(flags, 'replace');
  const revRaw = optional(flags, 'expected-revision');
  const title = optional(flags, 'title');
  const period = optional(flags, 'period');
  return importXlsxWorkbook(ctx, clientId, bytes, {
    fileName: filePath,
    ...(title !== undefined ? { title } : {}),
    ...(period !== undefined ? { periodEnd: period } : {}),
    ...(replace !== undefined ? { replaceWpRef: replace } : {}),
    ...(revRaw !== undefined ? { expectedRevision: parseNonNegIntFlag(revRaw, 'expected-revision') } : {}),
  });
}

/** swp sheet-export-xlsx --client <id> --ref WP-CUST-01 [--out <path.xlsx>] [--keep-sovereign-formulas] */
export function cmdSheetExportXlsx(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const out = exportSheetXlsx(ctx, clientId, wpRef, { keepSovereignFormulas: flags.has('keep-sovereign-formulas') });
  const outFlag = optional(flags, 'out');
  const outPath = outFlag === undefined ? null : resolve(outFlag);
  if (outPath !== null) writeBytesAtomic(outPath, out.bytes);
  return { wpRef, format: 'xlsx', outPath, bytes: out.bytes.length, sovereignValueCells: out.sovereignValueCells };
}

/** swp sheet-export-aje --client <id> --ref WP-CUST-01 [--out <path.json>] */
export function cmdSheetExportAje(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = buildAccess(flags, dataDir);
  const clientId = requireSheetFlag(flags, 'client');
  const wpRef = requireSheetFlag(flags, 'ref');
  const result = exportSheetAje(ctx, clientId, wpRef);
  const outFlag = optional(flags, 'out');
  if (outFlag !== undefined) writeJsonAtomic(resolve(outFlag), result.aje);
  return { wpRef, outPath: outFlag === undefined ? result.filePath : resolve(outFlag), aje: result.aje, skipped: result.skipped };
}

type XlsxCommandHandler = (flags: ReadonlyMap<string, string>, dataDir: string) => unknown;

/** Phase 3 .xlsx and AJE CLI commands, spread into the main command table. */
export const SHEET_XLSX_COMMANDS: readonly (readonly [string, XlsxCommandHandler])[] = [
  ['sheet-import-xlsx', (f, d) => cmdSheetImportXlsx(f, d)],
  ['sheet-export-xlsx', (f, d) => cmdSheetExportXlsx(f, d)],
  ['sheet-export-aje', (f, d) => cmdSheetExportAje(f, d)],
  ['sheet-aje', (f, d) => cmdSheetExportAje(f, d)],
];
