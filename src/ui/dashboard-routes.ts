/**
 * Loopback dashboard GET/POST routes for health, WIP, clients, intake, and entity-profile.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseJsonSafe, WorkpapersError } from '../core/index.ts';
import {
  computeWipSchedule,
  hydrateWorkspaceClients,
  listAuthorizedClients,
  loadStore,
  maskClientRecord,
  routeIntakeFile,
  saveStore,
} from '../domain/index.ts';
import { canAccessClient, type SeatAclContext } from '../module-contract/index.ts';
import { handleClientRegisterPost } from './client-register-route.ts';
import { handleEntityProfileGet, handleEntityProfilePost } from './entity-profile-route.ts';
import { handleLicenseDelete, handleLicenseGet, handleLicensePost, type LicenseRouteContext } from './license-routes.ts';
import { renderWorkpapersDashboardHtml } from './render.ts';
import { getActiveLicenseStatus } from '../support/license-store.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const HTTP_OK = 200;
const HTTP_NO_CONTENT = 204;
const HTTP_NOT_FOUND = 404;

/** Shared request context for dashboard routes. */
export interface UiRouteCtx {
  readonly dataDir: string;
  readonly seat: SeatAclContext;
  readonly bindHost: string;
  readonly licensePublicKey: string | null;
}

function licenseCtx(ctx: UiRouteCtx): LicenseRouteContext {
  return { dataDir: ctx.dataDir, licensePublicKey: ctx.licensePublicKey };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new WorkpapersError('FILE_TOO_LARGE', 'Request body exceeds 2 MiB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

async function handleIntakeRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UiRouteCtx,
): Promise<void> {
  const raw = await readRequestBody(req);
  const parsed = parseJsonSafe(raw) as Record<string, unknown>;
  const targetClientId = typeof parsed['targetClientId'] === 'string' ? parsed['targetClientId'] : '';
  const fileName = typeof parsed['fileName'] === 'string' ? parsed['fileName'] : '';
  const rawContent = typeof parsed['rawContent'] === 'string' ? parsed['rawContent'] : '';
  const store = loadStore(ctx.dataDir);
  const outcome = routeIntakeFile({
    seat: ctx.seat,
    targetClientId,
    fileName,
    rawContent,
    workspaceDir: ctx.dataDir,
    existingFiles: store.intakeFiles,
    auditLog: store.auditLog,
  });
  saveStore(ctx.dataDir, store);
  sendJson(res, HTTP_OK, outcome);
}

function workspaceStore(ctx: UiRouteCtx): ReturnType<typeof loadStore> {
  return hydrateWorkspaceClients(ctx.dataDir, loadStore(ctx.dataDir));
}

function handleIntakeList(res: ServerResponse, ctx: UiRouteCtx): void {
  const files = loadStore(ctx.dataDir).intakeFiles.filter((row) => canAccessClient(ctx.seat, row.clientId));
  sendJson(res, HTTP_OK, { files });
}

function asOfOrDefault(url: URL): string {
  return url.searchParams.get('asOf') ?? '2026-12-31';
}

function clientQuery(url: URL): string {
  return url.searchParams.get('client') ?? '';
}

function handleCoreApiGet(url: URL, res: ServerResponse, ctx: UiRouteCtx): boolean {
  if (url.pathname === '/api/health') {
    sendJson(res, HTTP_OK, { status: 'ok', bind: ctx.bindHost });
    return true;
  }
  if (url.pathname === '/api/wip') {
    sendJson(res, HTTP_OK, computeWipSchedule(asOfOrDefault(url), loadStore(ctx.dataDir).wipJobs));
    return true;
  }
  if (url.pathname === '/api/clients') {
    const clients = listAuthorizedClients(ctx.seat, workspaceStore(ctx).clients).map((row) => maskClientRecord(row));
    sendJson(res, HTTP_OK, { clients });
    return true;
  }
  return false;
}

function handleBooksApiGet(req: IncomingMessage, url: URL, res: ServerResponse, ctx: UiRouteCtx): boolean {
  if (url.pathname === '/api/intake') {
    handleIntakeList(res, ctx);
    return true;
  }
  if (url.pathname === '/api/entity-profile') {
    handleEntityProfileGet(res, ctx.dataDir, ctx.seat, clientQuery(url));
    return true;
  }
  return handleLicenseApiGet(req, url, res, ctx);
}

function handleApiGet(req: IncomingMessage, url: URL, res: ServerResponse, ctx: UiRouteCtx): boolean {
  if (handleCoreApiGet(url, res, ctx)) return true;
  return handleBooksApiGet(req, url, res, ctx);
}

function handleLicenseApiGet(req: IncomingMessage, url: URL, res: ServerResponse, ctx: UiRouteCtx): boolean {
  if (url.pathname !== '/api/license') return false;
  handleLicenseGet(req, res, licenseCtx(ctx));
  return true;
}

function handleGetRoute(req: IncomingMessage, url: URL, res: ServerResponse, ctx: UiRouteCtx): void {
  if (url.pathname === '/favicon.ico') {
    res.writeHead(HTTP_NO_CONTENT, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (url.pathname === '/') {
    res.writeHead(HTTP_OK, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderWorkpapersDashboardHtml(
      workspaceStore(ctx),
      ctx.seat,
      '2026-12-31',
      getActiveLicenseStatus(ctx.dataDir, ctx.licensePublicKey),
    ));
    return;
  }
  if (handleApiGet(req, url, res, ctx)) return;
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}

async function handlePostRoute(req: IncomingMessage, res: ServerResponse, ctx: UiRouteCtx, pathname: string): Promise<boolean> {
  if (pathname === '/api/intake/route') {
    await handleIntakeRoute(req, res, ctx);
    return true;
  }
  if (pathname === '/api/clients') {
    await handleClientRegisterPost(req, res, { dataDir: ctx.dataDir, seat: ctx.seat });
    return true;
  }
  if (pathname === '/api/entity-profile') {
    await handleEntityProfilePost(req, res, ctx.dataDir, ctx.seat);
    return true;
  }
  if (pathname === '/api/license') {
    await handleLicensePost(req, res, licenseCtx(ctx));
    return true;
  }
  return false;
}

/** Route dashboard HTML and JSON API requests that are not sheet endpoints. */
export async function routeDashboardRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UiRouteCtx,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'POST' && await handlePostRoute(req, res, ctx, url.pathname)) return;
  if (req.method === 'DELETE' && url.pathname === '/api/license') {
    await handleLicenseDelete(req, res, licenseCtx(ctx));
    return;
  }
  if (req.method === 'GET') {
    handleGetRoute(req, url, res, ctx);
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}
