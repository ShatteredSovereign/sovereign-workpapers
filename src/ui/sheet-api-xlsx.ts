/**
 * Phase 3 HTTP handlers: binary .xlsx import/export and AJE mapping/export for Custom Sheets.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  exportSheetAje,
  normalizeAjeMapping,
  removeAjeMapping,
  upsertAjeMapping,
} from '../domain/sheets/aje-export.ts';
import { MAX_XLSX_BYTES } from '../domain/sheets/io/bytes-io.ts';
import { loadSheet, saveSheet } from '../domain/sheets/index.ts';
import { exportSheetXlsx, importXlsxWorkbook } from '../domain/sheets/xlsx-service.ts';
import type { SheetAccess } from '../domain/sheets/index.ts';
import { readBinaryRequestBody, readJsonRequestBody } from './csrf.ts';
import {
  buildSheetPayload,
  requireExpectedRevision,
  sendJsonResponse,
  type SheetRouteTarget,
} from './sheet-api-helpers.ts';

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function queryInt(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) ? n : Number.NaN;
}

function optionalQuery(url: URL, key: string): string | undefined {
  const raw = url.searchParams.get(key);
  return raw === null || raw.trim() === '' ? undefined : raw.trim();
}

/** POST /api/clients/:clientId/sheets/import-xlsx[?title=&period=] — create sheets from a binary .xlsx upload. */
export async function handleImportXlsxNew(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SheetAccess,
  clientId: string,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const bytes = await readBinaryRequestBody(req, MAX_XLSX_BYTES);
  const title = optionalQuery(url, 'title');
  const period = optionalQuery(url, 'period');
  const outcome = importXlsxWorkbook(ctx, clientId, bytes, {
    fileName: optionalQuery(url, 'fileName') ?? 'upload.xlsx',
    ...(title !== undefined ? { title } : {}),
    ...(period !== undefined ? { periodEnd: period } : {}),
  });
  sendJsonResponse(res, HTTP_CREATED, outcome);
}

/** POST /api/clients/:clientId/sheets/:wpRef/import-xlsx?expectedRevision=N — replace sheet content from .xlsx. */
export async function handleImportXlsxReplace(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
  url: URL,
): Promise<void> {
  const bytes = await readBinaryRequestBody(req, MAX_XLSX_BYTES);
  const expectedRevision = queryInt(url, 'expectedRevision');
  const outcome = importXlsxWorkbook(target.ctx, target.clientId, bytes, {
    fileName: optionalQuery(url, 'fileName') ?? 'upload.xlsx',
    replaceWpRef: target.wpRef,
    ...(expectedRevision !== undefined ? { expectedRevision } : {}),
  });
  sendJsonResponse(res, HTTP_OK, { ...buildSheetPayload(target.ctx, target.clientId, target.wpRef), importResult: outcome });
}

/** GET /api/clients/:clientId/sheets/:wpRef/export.xlsx — download .xlsx (Sovereign formulas kept only with ?keepSovereignFormulas=1). */
export function handleExportXlsx(res: ServerResponse, target: SheetRouteTarget, url: URL): void {
  const keep = url.searchParams.get('keepSovereignFormulas') === '1';
  const out = exportSheetXlsx(target.ctx, target.clientId, target.wpRef, { keepSovereignFormulas: keep });
  res.writeHead(HTTP_OK, {
    'Content-Type': XLSX_MIME,
    'Content-Disposition': 'attachment; filename="' + out.fileName + '"',
    'Content-Length': String(out.bytes.length),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(out.bytes);
}

/** POST /api/clients/:clientId/sheets/:wpRef/export-aje — balanced sovereign.accounting.aje.v1 export. */
export async function handleExportAje(req: IncomingMessage, res: ServerResponse, target: SheetRouteTarget): Promise<void> {
  await readJsonRequestBody(req);
  const result = exportSheetAje(target.ctx, target.clientId, target.wpRef);
  sendJsonResponse(res, HTTP_OK, { aje: result.aje, skipped: result.skipped, filePath: result.filePath });
}

/** POST /api/clients/:clientId/sheets/:wpRef/aje-mappings — add/replace/remove an AJE mapping (edit_schedules). */
export async function handleAjeMapping(req: IncomingMessage, res: ServerResponse, target: SheetRouteTarget): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const removeId = body['removeMappingId'];
  const next =
    typeof removeId === 'string'
      ? removeAjeMapping(loaded.sheet, removeId)
      : upsertAjeMapping(loaded.sheet, normalizeAjeMapping(body['mapping'], 'aje-' + String(loaded.sheet.ajeMappings.length + 1)));
  saveSheet(target.ctx, target.clientId, next, expectedRevision);
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}
