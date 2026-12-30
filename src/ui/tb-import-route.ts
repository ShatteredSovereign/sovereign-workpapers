/**
 * Loopback GET/POST handlers for per-client Trial Balance import and listing.
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WorkpapersError } from '../core/index.ts';
import {
  appendAuditEntry,
  assembleLeadSheets,
  ensureClientRecord,
  getClientBooks,
  importTrialBalanceText,
  loadStore,
  saveStore,
  setClientBooks,
  summarizeTrialBalance,
  type LeadSheetBinder,
  type TrialBalanceAccount,
} from '../domain/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type SeatAclContext,
} from '../module-contract/index.ts';
import { xlsxBytesToTbCsv } from '../domain/tick-xlsx.ts';
import { MAX_XLSX_BYTES } from '../domain/sheets/io/bytes-io.ts';
import { assertLoopbackBinaryCsrf, assertLoopbackCsrf, readBinaryRequestBody, readJsonRequestBody } from './csrf.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const CLIENT_TB_RE = /^\/api\/clients\/([^/]+)\/trial-balance$/;

/** Shared request context for Trial Balance HTTP handlers. */
export interface TrialBalanceRouteCtx {
  readonly dataDir: string;
  readonly seat: SeatAclContext;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function errorStatus(err: unknown): number {
  if (err instanceof WorkpapersError && (err.code === 'ACL_DENIED' || err.code === 'UNAUTHORIZED')) {
    return HTTP_FORBIDDEN;
  }
  return HTTP_BAD_REQUEST;
}

function gateClient(seat: SeatAclContext, clientId: string, write: boolean): void {
  if (write) assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  else assertWorkpapersActionAllowed(seat.role, 'view_workpapers');
  assertClientAclAllowed(seat, clientId);
}

function rawContentOf(body: Record<string, unknown>): string {
  const raw = body['rawContent'];
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new WorkpapersError('INVALID_INPUT', 'rawContent is required to import a Trial Balance');
  }
  return raw;
}

function leadSheetPayload(tb: readonly TrialBalanceAccount[]): {
  readonly leadSheets: LeadSheetBinder['sections'];
  readonly leadSheetError: string | null;
} {
  if (tb.length === 0) return { leadSheets: [], leadSheetError: null };
  try {
    return { leadSheets: assembleLeadSheets(tb).sections, leadSheetError: null };
  } catch (err: unknown) {
    // intentional-fallback: TB listing still succeeds when lead-sheet assembly fails closed.
    const message = err instanceof Error ? err.message : 'Lead sheet assembly failed';
    return { leadSheets: [], leadSheetError: message };
  }
}

function persistImportedTb(ctx: TrialBalanceRouteCtx, clientId: string, raw: string, tb: readonly TrialBalanceAccount[]): void {
  const store = loadStore(ctx.dataDir);
  ensureClientRecord(store, clientId);
  const prev = getClientBooks(store, clientId) ?? {};
  const next = setClientBooks(store, clientId, { ...prev, trialBalance: [...tb] });
  appendAuditEntry(next.auditLog, {
    seatId: ctx.seat.seatId,
    action: 'CLIENT_BOOKS_UPDATED',
    clientId,
    sha256: createHash('sha256').update(raw, 'utf8').digest('hex'),
    detail: 'Loaded ' + String(tb.length) + ' TB accounts for ' + clientId,
  });
  saveStore(ctx.dataDir, next);
}

function handleGet(res: ServerResponse, ctx: TrialBalanceRouteCtx, clientId: string): void {
  gateClient(ctx.seat, clientId, false);
  const books = getClientBooks(loadStore(ctx.dataDir), clientId);
  const trialBalance = books?.trialBalance ?? [];
  sendJson(res, HTTP_OK, { clientId, trialBalance, ...leadSheetPayload(trialBalance) });
}

function isXlsxUpload(req: IncomingMessage): boolean {
  const raw = req.headers['content-type'];
  const value = typeof raw === 'string' ? raw.toLowerCase() : '';
  return value.includes('spreadsheetml') || value.includes('octet-stream');
}

function sendImportedTb(res: ServerResponse, clientId: string, tb: readonly TrialBalanceAccount[]): void {
  const totals = summarizeTrialBalance(tb);
  sendJson(res, HTTP_OK, {
    clientId,
    accountCount: tb.length,
    debitCents: totals.debitCents,
    creditCents: totals.creditCents,
    trialBalance: tb,
    ...leadSheetPayload(tb),
  });
}

async function handleXlsxPost(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TrialBalanceRouteCtx,
  clientId: string,
): Promise<void> {
  assertLoopbackBinaryCsrf(req);
  gateClient(ctx.seat, clientId, true);
  const raw = xlsxBytesToTbCsv(await readBinaryRequestBody(req, MAX_XLSX_BYTES));
  const tb = importTrialBalanceText(raw);
  persistImportedTb(ctx, clientId, raw, tb);
  sendImportedTb(res, clientId, tb);
}

async function handlePost(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TrialBalanceRouteCtx,
  clientId: string,
): Promise<void> {
  if (isXlsxUpload(req)) {
    await handleXlsxPost(req, res, ctx, clientId);
    return;
  }
  assertLoopbackCsrf(req, true);
  gateClient(ctx.seat, clientId, true);
  const raw = rawContentOf(await readJsonRequestBody(req));
  const tb = importTrialBalanceText(raw);
  persistImportedTb(ctx, clientId, raw, tb);
  sendImportedTb(res, clientId, tb);
}

async function dispatchTrialBalance(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TrialBalanceRouteCtx,
  clientId: string,
): Promise<void> {
  if (req.method === 'GET') {
    handleGet(res, ctx, clientId);
    return;
  }
  if (req.method === 'POST') {
    await handlePost(req, res, ctx, clientId);
    return;
  }
  sendJson(res, HTTP_BAD_REQUEST, { error: 'Method not allowed' });
}

function sendTrialBalanceError(res: ServerResponse, err: unknown): void {
  const message = err instanceof Error ? err.message : 'Trial Balance import failed';
  sendJson(res, errorStatus(err), { error: message });
}

/** Handle /api/clients/:clientId/trial-balance. Returns true when matched. */
export async function tryHandleTrialBalanceRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TrialBalanceRouteCtx,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const match = CLIENT_TB_RE.exec(url.pathname);
  if (match === null) return false;
  try {
    await dispatchTrialBalance(req, res, ctx, decodeURIComponent(match[1] ?? ''));
    return true;
  } catch (err: unknown) {
    // intentional-fallback: HTTP handlers convert domain errors into JSON status responses.
    sendTrialBalanceError(res, err);
    return true;
  }
}
