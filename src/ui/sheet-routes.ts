/**
 * Loopback HTTP router for Custom Workpaper Sheets API, Grid UI, and Print View (WP-CS-08).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  exportSheetToDelimited,
  listFirmTemplates,
  listSheets,
  listStarterTemplates,
  loadSheet,
  recalcWorkbook,
} from '../domain/sheets/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { assertLoopbackBinaryCsrf, assertLoopbackCsrf, isBinaryUploadPath, isMutationMethod } from './csrf.ts';
import {
  handleAjeMapping,
  handleExportAje,
  handleExportXlsx,
  handleImportXlsxNew,
  handleImportXlsxReplace,
} from './sheet-api-xlsx.ts';
import {
  buildSheetAccess,
  buildSheetPayload,
  sendJsonResponse,
  sendTextResponse,
  type SheetRouteTarget,
} from './sheet-api-helpers.ts';
import {
  handleCreateSheet,
  handleImportCsv,
  handlePasteRange,
  handlePatchCells,
} from './sheet-api-mutations.ts';
import {
  handleAddNote,
  handleClearNote,
  handleSaveTemplate,
  handleSignOff,
  handleTickmark,
  handleUnlock,
} from './sheet-api-review.ts';
import { SHEET_GRID_JS_FULL } from './sheet-grid-script.ts';
import { handleUiPageGet } from './sheet-page-route.ts';

const HTTP_OK = 200;

/** Request context passed from server.ts into sheet route dispatcher. */
export interface SheetRouterContext {
  readonly url: URL;
  readonly dataDir: string;
  readonly seat: SeatAclContext;
}

const SHEET_PREFIX_RE = /^\/(?:sheets(?:\/|$)|api\/sheets(?:\/|$)|api\/clients\/[^/]+\/sheets(?:\/|$))/;
const UI_PAGE_RE = /^\/sheets\/([^/]+)\/([^/]+)(\/print)?$/;
const CLIENT_IMPORT_XLSX_RE = /^\/api\/clients\/([^/]+)\/sheets\/import-xlsx$/;
const CLIENT_SHEETS_RE = /^\/api\/clients\/([^/]+)\/sheets$/;
const SINGLE_SHEET_RE = /^\/api\/clients\/([^/]+)\/sheets\/([^/]+)(?:\/(.+))?$/;

function handleSheetGetSubroute(
  res: ServerResponse,
  rctx: SheetRouterContext,
  target: SheetRouteTarget,
  sub: string | undefined,
): boolean {
  if (sub === undefined) {
    sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
    return true;
  }
  if (sub === 'export.xlsx') {
    handleExportXlsx(res, target, rctx.url);
    return true;
  }
  if (sub === 'export.csv') {
    const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
    const evaluated = recalcWorkbook(target.ctx, target.clientId, target.wpRef);
    const formulas = rctx.url.searchParams.get('formulas') === '1';
    const unsafeKeepFormulas = rctx.url.searchParams.get('unsafeKeepFormulas') === '1';
    const csv = exportSheetToDelimited(loaded.sheet, evaluated, { formulas, unsafeKeepFormulas });
    const filename = loaded.sheet.wpRef + '.csv';
    sendTextResponse(res, HTTP_OK, csv, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + filename + '"',
    });
    return true;
  }
  return false;
}

type MutationHandler = (req: IncomingMessage, res: ServerResponse, target: SheetRouteTarget) => Promise<void>;

const POST_SUBROUTES: ReadonlyMap<string, MutationHandler> = new Map<string, MutationHandler>([
  ['paste', handlePasteRange],
  ['import-csv', handleImportCsv],
  ['tickmarks', handleTickmark],
  ['notes', handleAddNote],
  ['signoff', handleSignOff],
  ['unlock', handleUnlock],
  ['save-template', handleSaveTemplate],
  ['export-aje', handleExportAje],
  ['aje-mappings', handleAjeMapping],
]);

async function handlePostSubroute(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
  sub: string,
): Promise<boolean> {
  const direct = POST_SUBROUTES.get(sub);
  if (direct !== undefined) {
    await direct(req, res, target);
    return true;
  }
  const clearMatch = /^notes\/([^/]+)\/clear$/.exec(sub);
  if (clearMatch === null) return false;
  await handleClearNote(req, res, { ...target, noteId: decodeURIComponent(clearMatch[1] ?? '') });
  return true;
}

function isXlsxReplace(method: string | undefined, sub: string): boolean {
  return method === 'POST' && sub === 'import-xlsx';
}

async function handleSheetMutationSubroute(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
  sub: string | undefined,
): Promise<boolean> {
  if (sub === undefined) return false;
  if (isXlsxReplace(req.method, sub)) {
    await handleImportXlsxReplace(req, res, target, new URL(req.url ?? '/', 'http://127.0.0.1'));
    return true;
  }
  if (req.method === 'PATCH' && sub === 'cells') {
    await handlePatchCells(req, res, target);
    return true;
  }
  if (req.method !== 'POST') return false;
  return handlePostSubroute(req, res, target, sub);
}

async function handleClientSheetCollection(
  req: IncomingMessage,
  res: ServerResponse,
  rctx: SheetRouterContext,
  clientId: string,
): Promise<boolean> {
  const ctx = buildSheetAccess(rctx.dataDir, rctx.seat);
  if (req.method === 'GET') {
    sendJsonResponse(res, HTTP_OK, { clientId, sheets: listSheets(ctx, clientId) });
    return true;
  }
  if (req.method === 'POST') {
    await handleCreateSheet(req, res, ctx, clientId);
    return true;
  }
  return false;
}

async function handleSingleSheetRoute(
  req: IncomingMessage,
  res: ServerResponse,
  rctx: SheetRouterContext,
  match: RegExpExecArray,
): Promise<boolean> {
  const ctx = buildSheetAccess(rctx.dataDir, rctx.seat);
  const target: SheetRouteTarget = {
    ctx,
    clientId: decodeURIComponent(match[1] ?? ''),
    wpRef: decodeURIComponent(match[2] ?? ''),
  };
  if (req.method === 'GET') return handleSheetGetSubroute(res, rctx, target, match[3]);
  return handleSheetMutationSubroute(req, res, target, match[3]);
}

async function tryHandleNewXlsxImport(
  req: IncomingMessage,
  res: ServerResponse,
  rctx: SheetRouterContext,
): Promise<boolean> {
  const match = CLIENT_IMPORT_XLSX_RE.exec(rctx.url.pathname);
  if (match === null || req.method !== 'POST') return false;
  await handleImportXlsxNew(req, res, buildSheetAccess(rctx.dataDir, rctx.seat), decodeURIComponent(match[1] ?? ''));
  return true;
}

async function dispatchSheetApi(
  req: IncomingMessage,
  res: ServerResponse,
  rctx: SheetRouterContext,
): Promise<boolean> {
  const path = rctx.url.pathname;
  if (req.method === 'GET' && path === '/api/sheets/templates') {
    const ctx = buildSheetAccess(rctx.dataDir, rctx.seat);
    sendJsonResponse(res, HTTP_OK, { starterTemplates: listStarterTemplates(), firmTemplates: listFirmTemplates(ctx) });
    return true;
  }
  if (await tryHandleNewXlsxImport(req, res, rctx)) return true;
  const listMatch = CLIENT_SHEETS_RE.exec(path);
  if (listMatch !== null) return handleClientSheetCollection(req, res, rctx, decodeURIComponent(listMatch[1] ?? ''));
  const singleMatch = SINGLE_SHEET_RE.exec(path);
  if (singleMatch === null) return false;
  return handleSingleSheetRoute(req, res, rctx, singleMatch);
}

function assertSheetRouteCsrf(req: IncomingMessage, path: string): void {
  const mutation = isMutationMethod(req.method);
  if (mutation && isBinaryUploadPath(path)) {
    assertLoopbackBinaryCsrf(req);
    return;
  }
  assertLoopbackCsrf(req, mutation);
}

/** Handle any Custom Workpaper Sheet route (returns true if matched, false otherwise). */
export async function tryHandleSheetRoute(
  req: IncomingMessage,
  res: ServerResponse,
  rctx: SheetRouterContext,
): Promise<boolean> {
  const path = rctx.url.pathname;
  if (!SHEET_PREFIX_RE.test(path)) return false;
  assertSheetRouteCsrf(req, path);
  if (req.method === 'GET' && path === '/sheets/grid.js') {
    sendTextResponse(res, HTTP_OK, SHEET_GRID_JS_FULL, { 'Content-Type': 'application/javascript; charset=utf-8' });
    return true;
  }
  if (req.method === 'GET') {
    const uiMatch = UI_PAGE_RE.exec(path);
    if (uiMatch !== null) return handleUiPageGet(res, rctx, uiMatch);
  }
  return dispatchSheetApi(req, res, rctx);
}
