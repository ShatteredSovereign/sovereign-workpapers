/**
 * Sheet creation, cell patching, TSV/CSV paste, and CSV import HTTP handlers.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fail, stripBidiAndControl } from '../core/index.ts';
import {
  SHEET_LIMITS,
  createSheet,
  createSheetFromTemplate,
  formatCellKey,
  importDelimitedToCells,
  loadSheet,
  parseLocalCellRef,
  parseRawDelimited,
  saveSheet,
  type SheetAccess,
  type SheetCell,
} from '../domain/sheets/index.ts';
import { readJsonRequestBody } from './csrf.ts';
import {
  buildSheetPayload,
  classifyRawCellInput,
  mergeCellPatch,
  requireBodyString,
  requireExpectedRevision,
  sendJsonResponse,
  type SheetRouteTarget,
} from './sheet-api-helpers.ts';

const HTTP_OK = 200;
const HTTP_CREATED = 201;

function optionalStr(body: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const v = body[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** POST /api/clients/:clientId/sheets — create blank or template-based sheet. */
export async function handleCreateSheet(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SheetAccess,
  clientId: string,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const periodEnd = optionalStr(body, 'periodEnd') ?? '2026-12-31';
  const wpRef = optionalStr(body, 'wpRef');
  const templateId = optionalStr(body, 'templateId');
  const title = optionalStr(body, 'title');
  const rec =
    templateId !== undefined
      ? createSheetFromTemplate(ctx, {
          clientId,
          templateId,
          periodEnd,
          ...(title !== undefined ? { title } : {}),
          ...(wpRef !== undefined ? { wpRef } : {}),
        })
      : createSheet(ctx, {
          clientId,
          title: title ?? 'Custom Workpaper',
          periodEnd,
          ...(wpRef !== undefined ? { wpRef } : {}),
        });
  sendJsonResponse(res, HTTP_CREATED, buildSheetPayload(ctx, clientId, rec.sheet.wpRef));
}

function applySinglePatch(map: Map<string, SheetCell>, rawKey: string, patchVal: unknown): void {
  const key = rawKey.toUpperCase();
  if (parseLocalCellRef(key) === null) fail('INVALID_INPUT', 'Invalid cell key: ' + rawKey);
  if (patchVal === null) {
    map.delete(key);
    return;
  }
  if (typeof patchVal !== 'object' || Array.isArray(patchVal)) {
    fail('INVALID_INPUT', 'Cell patch must be an object or null');
  }
  const merged = mergeCellPatch(map.get(key), patchVal);
  if (merged.kind === 'blank' && merged.input === '') map.delete(key);
  else map.set(key, merged);
}

function applyCellPatches(
  currentCells: Readonly<Record<string, SheetCell>>,
  patches: Readonly<Record<string, unknown>>,
): Record<string, SheetCell> {
  const map = new Map<string, SheetCell>(Object.entries(currentCells));
  for (const [rawKey, patchVal] of Object.entries(patches)) {
    applySinglePatch(map, rawKey, patchVal);
  }
  return Object.fromEntries(map);
}

/** PATCH /api/clients/:clientId/sheets/:wpRef/cells — optimistic-concurrency cell patch. */
export async function handlePatchCells(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const rawCells = body['cells'];
  if (typeof rawCells !== 'object' || rawCells === null || Array.isArray(rawCells)) {
    fail('INVALID_INPUT', 'cells object is required');
  }
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const nextCells = applyCellPatches(loaded.sheet.cells, rawCells as Record<string, unknown>);
  saveSheet(target.ctx, target.clientId, { ...loaded.sheet, cells: nextCells }, expectedRevision);
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

function applyPastedRow(
  map: Map<string, SheetCell>,
  row: readonly string[],
  rowNum: number,
  startCol: number,
): number {
  for (let c = 0; c < row.length; c++) {
    const key = formatCellKey(rowNum, startCol + c);
    const cell = classifyRawCellInput(row[c] ?? '');
    if (cell.kind === 'blank') map.delete(key);
    else map.set(key, cell);
  }
  return row.length;
}

function pasteRowsIntoCells(
  existing: Readonly<Record<string, SheetCell>>,
  rows: readonly (readonly string[])[],
  startRow: number,
  startCol: number,
): Record<string, SheetCell> {
  const map = new Map<string, SheetCell>(Object.entries(existing));
  let pasted = 0;
  for (let r = 0; r < rows.length; r++) {
    pasted += applyPastedRow(map, rows[r] ?? [], startRow + r, startCol);
    if (pasted > SHEET_LIMITS.MAX_NON_BLANK_CELLS) fail('SHEET_LIMIT', 'Paste exceeds cell limit');
  }
  return Object.fromEntries(map);
}

/** POST /api/clients/:clientId/sheets/:wpRef/paste — paste TSV/CSV range starting at startCell. */
export async function handlePasteRange(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const startCell = requireBodyString(body, 'startCell').toUpperCase();
  const ref = parseLocalCellRef(startCell);
  if (ref === null) fail('INVALID_INPUT', 'Invalid startCell reference');
  const rawText = typeof body['text'] === 'string' ? stripBidiAndControl(body['text']) : '';
  const delim = body['delimiter'] === ',' ? ',' : '\t';
  const rows = parseRawDelimited(rawText, delim);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const nextCells = pasteRowsIntoCells(loaded.sheet.cells, rows, ref.row, ref.col);
  saveSheet(target.ctx, target.clientId, { ...loaded.sheet, cells: nextCells }, expectedRevision);
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

/** POST /api/clients/:clientId/sheets/:wpRef/import-csv — import delimited data into sheet. */
export async function handleImportCsv(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const rawText = typeof body['text'] === 'string' ? body['text'] : '';
  const delim = body['delimiter'] === '\t' ? '\t' : ',';
  const imported = importDelimitedToCells(rawText, delim);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  saveSheet(target.ctx, target.clientId, { ...loaded.sheet, cells: imported.cells }, expectedRevision);
  sendJsonResponse(res, HTTP_OK, {
    ...buildSheetPayload(target.ctx, target.clientId, target.wpRef),
    importReport: imported.report,
  });
}
