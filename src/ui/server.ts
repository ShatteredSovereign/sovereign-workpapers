/**
 * Loopback-only (127.0.0.1) HTTP server for Sovereign Workpapers Web UI and local JSON API.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { parseJsonSafe, WorkpapersError } from '../core/index.ts';
import {
  computeWipSchedule,
  initStore,
  listAuthorizedClients,
  loadStore,
  routeIntakeFile,
  saveStore,
} from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { renderWorkpapersDashboardHtml } from './render.ts';
import { tryHandleSheetRoute } from './sheet-routes.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_PAYLOAD_TOO_LARGE = 413;

/** Options for starting the loopback-only Web UI server. */
export interface WorkpapersServerOptions {
  readonly dataDir: string;
  readonly port?: number;
  readonly seat?: SeatAclContext;
}

/** Running server handle with bound loopback URL. */
export interface RunningWorkpapersServer {
  readonly server: Server;
  readonly url: string;
  readonly close: () => Promise<void>;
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
  dataDir: string,
  seat: SeatAclContext,
): Promise<void> {
  const raw = await readRequestBody(req);
  const parsed = parseJsonSafe(raw) as Record<string, unknown>;
  const targetClientId = typeof parsed['targetClientId'] === 'string' ? parsed['targetClientId'] : '';
  const fileName = typeof parsed['fileName'] === 'string' ? parsed['fileName'] : '';
  const rawContent = typeof parsed['rawContent'] === 'string' ? parsed['rawContent'] : '';
  const store = loadStore(dataDir);
  const outcome = routeIntakeFile({
    seat,
    targetClientId,
    fileName,
    rawContent,
    workspaceDir: dataDir,
    existingFiles: store.intakeFiles,
    auditLog: store.auditLog,
  });
  saveStore(dataDir, store);
  sendJson(res, HTTP_OK, outcome);
}

/** Start the Sovereign Workpapers Web UI strictly bound to 127.0.0.1. */
function handleGetRoute(url: URL, res: ServerResponse, dataDir: string, seat: SeatAclContext): void {
  if (url.pathname === '/') {
    res.writeHead(HTTP_OK, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderWorkpapersDashboardHtml(loadStore(dataDir), seat));
    return;
  }
  if (url.pathname === '/api/health') {
    sendJson(res, HTTP_OK, { status: 'ok', bind: '127.0.0.1' });
    return;
  }
  if (url.pathname === '/api/wip') {
    sendJson(res, HTTP_OK, computeWipSchedule(url.searchParams.get('asOf') ?? '2026-12-31', loadStore(dataDir).wipJobs));
    return;
  }
  if (url.pathname === '/api/clients') {
    sendJson(res, HTTP_OK, { clients: listAuthorizedClients(seat, loadStore(dataDir).clients) });
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}

async function routeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  dataDir: string,
  seat: SeatAclContext,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (await tryHandleSheetRoute(req, res, { url, dataDir, seat })) return;
  if (req.method === 'POST' && url.pathname === '/api/intake/route') {
    await handleIntakeRoute(req, res, dataDir, seat);
    return;
  }
  if (req.method === 'GET') {
    handleGetRoute(url, res, dataDir, seat);
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
}

const ERROR_STATUS_MAP: ReadonlyMap<string, number> = new Map([
  ['ACL_DENIED', HTTP_FORBIDDEN],
  ['UNAUTHORIZED', HTTP_FORBIDDEN],
  ['SHEET_NOT_FOUND', HTTP_NOT_FOUND],
  ['NOT_FOUND', HTTP_NOT_FOUND],
  ['SHEET_CONFLICT', HTTP_CONFLICT],
  ['SHEET_LOCKED', HTTP_CONFLICT],
  ['SHEET_DUPLICATE_TITLE', HTTP_CONFLICT],
  ['FILE_TOO_LARGE', HTTP_PAYLOAD_TOO_LARGE],
]);

function mapErrorStatus(err: unknown): number {
  if (!(err instanceof WorkpapersError)) return HTTP_BAD_REQUEST;
  return ERROR_STATUS_MAP.get(err.code) ?? HTTP_BAD_REQUEST;
}

/** Start the Sovereign Workpapers Web UI strictly bound to 127.0.0.1. */
function listenLoopback(server: Server, port: number): Promise<number> {
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve(typeof addr === 'object' && addr !== null ? addr.port : 0);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => {
      if (err !== undefined) { reject(err); return; }
      resolve();
    });
  });
}

/** Start the Sovereign Workpapers Web UI strictly bound to 127.0.0.1. */
export async function startWorkpapersServer(
  options: WorkpapersServerOptions,
): Promise<RunningWorkpapersServer> {
  initStore(options.dataDir);
  const seat: SeatAclContext = options.seat ?? { seatId: 'local-owner', role: 'owner', allowedClientIds: [] };
  const server = createServer((req, res) => {
    void routeRequest(req, res, options.dataDir, seat).catch((err: unknown) => {
      sendJson(res, mapErrorStatus(err), { error: err instanceof Error ? err.message : 'Request failed' });
    });
  });
  const boundPort = await listenLoopback(server, options.port ?? 0);
  return { server, url: `http://127.0.0.1:${boundPort}`, close: () => closeServer(server) };
}
