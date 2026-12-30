/**
 * Loopback POST /api/clients/:clientId/tick-and-tie for CSV, JSON, PDF text, or Excel schedules.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WorkpapersError } from '../core/index.ts';
import {
  getClientBooks,
  ingestSubScheduleCsv,
  ingestSubScheduleJson,
  ingestSubSchedulePdfText,
  loadStore,
  reconcileTickAndTie,
  type IngestedSubSchedule,
} from '../domain/index.ts';
import { extractPdfText } from '../domain/pdf-text.ts';
import { ingestPdfScheduleText } from '../domain/pdf-schedule.ts';
import { xlsxBytesToTickCsv } from '../domain/tick-xlsx.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type SeatAclContext,
} from '../module-contract/index.ts';
import { assertLoopbackBinaryCsrf, assertLoopbackCsrf, assertLoopbackPdfCsrf, readBinaryRequestBody, readJsonRequestBody } from './csrf.ts';
import { MAX_XLSX_BYTES } from '../domain/sheets/io/bytes-io.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const TICK_RE = /^\/api\/clients\/([^/]+)\/tick-and-tie$/;

/** Shared request context for Tick-and-Tie HTTP handlers. */
export interface TickTieRouteCtx {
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

function requiredString(body: Record<string, unknown>, key: string, message: string): string {
  const raw = body[key];
  if (typeof raw !== 'string' || raw.trim() === '') throw new WorkpapersError('INVALID_INPUT', message);
  return raw;
}

function ingestTextSchedule(fileName: string, rawContent: string): IngestedSubSchedule {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json')) return ingestSubScheduleJson(rawContent, 'JSON');
  if (lower.endsWith('.txt') || lower.endsWith('.pdf')) return ingestSubSchedulePdfText(rawContent, 'PDF_TABLE');
  return ingestSubScheduleCsv(rawContent, 'CSV');
}

function clientTrialBalance(dataDir: string, clientId: string) {
  const trialBalance = getClientBooks(loadStore(dataDir), clientId)?.trialBalance ?? [];
  if (trialBalance.length === 0) {
    throw new WorkpapersError('INVALID_INPUT', 'Import a Trial Balance for this client before tick-and-tie');
  }
  return trialBalance;
}

function sendReconciliation(res: ServerResponse, clientId: string, ingested: IngestedSubSchedule, dataDir: string): void {
  if (ingested.rows.length === 0) {
    throw new WorkpapersError('INVALID_INPUT', 'No schedule rows found. Use CSV, Excel, JSON, or a PDF text extract.');
  }
  const reconciliation = reconcileTickAndTie(ingested.rows, clientTrialBalance(dataDir, clientId), 0);
  sendJson(res, HTTP_OK, { clientId, reconciliation });
}

function gateTick(seat: SeatAclContext, clientId: string): void {
  assertWorkpapersActionAllowed(seat.role, 'run_tie_out');
  assertClientAclAllowed(seat, clientId);
}

function contentTypeOf(req: IncomingMessage): string {
  const raw = req.headers['content-type'];
  return typeof raw === 'string' ? raw.toLowerCase() : '';
}

function isXlsxUpload(req: IncomingMessage): boolean {
  const value = contentTypeOf(req);
  return value.includes('spreadsheetml') || value.includes('octet-stream');
}

function isPdfUpload(req: IncomingMessage): boolean {
  return contentTypeOf(req).includes('application/pdf');
}

async function handleXlsxPost(req: IncomingMessage, res: ServerResponse, ctx: TickTieRouteCtx, clientId: string): Promise<void> {
  assertLoopbackBinaryCsrf(req);
  gateTick(ctx.seat, clientId);
  const bytes = await readBinaryRequestBody(req, MAX_XLSX_BYTES);
  sendReconciliation(res, clientId, ingestSubScheduleCsv(xlsxBytesToTickCsv(bytes), 'EXCEL'), ctx.dataDir);
}

async function handlePdfPost(req: IncomingMessage, res: ServerResponse, ctx: TickTieRouteCtx, clientId: string): Promise<void> {
  assertLoopbackPdfCsrf(req);
  gateTick(ctx.seat, clientId);
  const bytes = await readBinaryRequestBody(req, 10 * 1024 * 1024);
  const text = extractPdfText(bytes);
  sendReconciliation(res, clientId, ingestPdfScheduleText(text, clientTrialBalance(ctx.dataDir, clientId)), ctx.dataDir);
}

async function handleJsonPost(req: IncomingMessage, res: ServerResponse, ctx: TickTieRouteCtx, clientId: string): Promise<void> {
  assertLoopbackCsrf(req, true);
  gateTick(ctx.seat, clientId);
  const body = await readJsonRequestBody(req);
  const fileName = requiredString(body, 'fileName', 'Choose a supporting schedule file first');
  const rawContent = requiredString(body, 'rawContent', 'Schedule file is empty');
  sendReconciliation(res, clientId, ingestTextSchedule(fileName, rawContent), ctx.dataDir);
}

async function handlePost(req: IncomingMessage, res: ServerResponse, ctx: TickTieRouteCtx, clientId: string): Promise<void> {
  if (isPdfUpload(req)) {
    await handlePdfPost(req, res, ctx, clientId);
    return;
  }
  if (isXlsxUpload(req)) {
    await handleXlsxPost(req, res, ctx, clientId);
    return;
  }
  await handleJsonPost(req, res, ctx, clientId);
}

/** Handle /api/clients/:clientId/tick-and-tie. Returns true when matched. */
export async function tryHandleTickTieRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TickTieRouteCtx,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const match = TICK_RE.exec(url.pathname);
  if (match === null) return false;
  try {
    if (req.method !== 'POST') {
      sendJson(res, HTTP_BAD_REQUEST, { error: 'Method not allowed' });
      return true;
    }
    await handlePost(req, res, ctx, decodeURIComponent(match[1] ?? ''));
    return true;
  } catch (err: unknown) {
    // intentional-fallback: HTTP handlers convert domain errors into JSON status responses.
    const message = err instanceof Error ? err.message : 'Tick-and-tie failed';
    sendJson(res, errorStatus(err), { error: message });
    return true;
  }
}
