/**
 * Loopback POST /api/clients handler: owner/partner unrestricted seats can
 * register a Workpapers-native client. Restricted seats stay fail-closed.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WorkpapersError } from '../core/index.ts';
import { maskClientRecord, registerWorkspaceClient } from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { assertLoopbackCsrf, readJsonRequestBody } from './csrf.ts';

const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;

/** Shared request context for client-registration HTTP handlers. */
export interface ClientRegisterRouteCtx {
  readonly dataDir: string;
  readonly seat: SeatAclContext;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function errorStatus(err: unknown): number {
  if (err instanceof WorkpapersError && (err.code === 'ACL_DENIED' || err.code === 'UNAUTHORIZED')) {
    return HTTP_FORBIDDEN;
  }
  return HTTP_BAD_REQUEST;
}

function optionalClientId(body: Record<string, unknown>): string | undefined {
  const raw = body['clientId'];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new WorkpapersError('INVALID_INPUT', 'clientId must be text');
  }
  return raw;
}

function requiredDisplayName(body: Record<string, unknown>): string {
  const raw = body['displayName'];
  if (typeof raw !== 'string') {
    throw new WorkpapersError('INVALID_INPUT', 'Enter a client name');
  }
  return raw;
}

/** POST /api/clients — register a Workpapers-native client. */
export async function handleClientRegisterPost(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ClientRegisterRouteCtx,
): Promise<void> {
  try {
    assertLoopbackCsrf(req, true);
    const body = await readJsonRequestBody(req);
    const clientId = optionalClientId(body);
    const client = registerWorkspaceClient(ctx.dataDir, ctx.seat, {
      displayName: requiredDisplayName(body),
      ...(clientId !== undefined ? { clientId } : {}),
    });
    sendJson(res, HTTP_CREATED, { client: maskClientRecord(client) });
  } catch (err: unknown) {
    // intentional-fallback: HTTP handlers convert domain errors into JSON status responses.
    const message = err instanceof Error ? err.message : 'Could not add the client';
    sendJson(res, errorStatus(err), { error: message });
  }
}
