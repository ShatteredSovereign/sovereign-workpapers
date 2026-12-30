/**
 * Loopback-only HTTP server for Sovereign Workpapers Web UI and local JSON API.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { WorkpapersError } from '../core/index.ts';
import { initStore, maskedProfileMessage } from '../domain/index.ts';
import { defaultLocalSeat, type SeatAclContext } from '../module-contract/index.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { routeDashboardRequest } from './dashboard-routes.ts';
import { assertLoopbackHost, loopbackUrl } from './loopback.ts';
import { tryHandleSheetRoute } from './sheet-routes.ts';
import { tryHandleTickTieRoute } from './tick-tie-route.ts';
import { tryHandleTrialBalanceRoute } from './tb-import-route.ts';

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_PAYLOAD_TOO_LARGE = 413;

/** Options for starting the loopback-only Web UI server. */
export interface WorkpapersServerOptions {
  readonly dataDir: string;
  readonly port?: number;
  readonly host?: string;
  readonly seat?: SeatAclContext;
  readonly licensePublicKey?: string | null;
}

/** Running server handle with bound loopback URL. */
export interface RunningWorkpapersServer {
  readonly server: Server;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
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

function listenLoopback(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve) => {
    server.listen(port, host, () => {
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

function sendRouteError(res: ServerResponse, err: unknown): void {
  const message = err instanceof Error ? maskedProfileMessage(err.message) : 'Request failed';
  sendJson(res, mapErrorStatus(err), { error: message });
}

async function dispatchRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: {
    readonly dataDir: string;
    readonly seat: SeatAclContext;
    readonly host: string;
    readonly licensePublicKey: string | null;
  },
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (await tryHandleSheetRoute(req, res, { url, dataDir: ctx.dataDir, seat: ctx.seat })) return;
  if (await tryHandleTrialBalanceRoute(req, res, { dataDir: ctx.dataDir, seat: ctx.seat })) return;
  if (await tryHandleTickTieRoute(req, res, { dataDir: ctx.dataDir, seat: ctx.seat })) return;
  await routeDashboardRequest(req, res, {
    dataDir: ctx.dataDir, seat: ctx.seat, bindHost: ctx.host, licensePublicKey: ctx.licensePublicKey,
  });
}

/** Start the Sovereign Workpapers Web UI on a loopback host (default 127.0.0.1). */
export async function startWorkpapersServer(
  options: WorkpapersServerOptions,
): Promise<RunningWorkpapersServer> {
  initStore(options.dataDir);
  const host = assertLoopbackHost(options.host);
  const seat: SeatAclContext = options.seat ?? defaultLocalSeat();
  const licensePublicKey = options.licensePublicKey === undefined
    ? resolveLicensePublicKey()
    : options.licensePublicKey;
  const server = createServer((req, res) => {
    void dispatchRequest(req, res, { dataDir: options.dataDir, seat, host, licensePublicKey }).catch((err: unknown) => { sendRouteError(res, err); });
  });
  const boundPort = await listenLoopback(server, options.port ?? 0, host);
  return {
    server,
    url: loopbackUrl(host, boundPort),
    host,
    port: boundPort,
    close: () => closeServer(server),
  };
}
