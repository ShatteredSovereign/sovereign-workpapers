/**
 * Loopback POST/GET handlers for entity-profile import and masked client metadata.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WorkpapersError } from '../core/index.ts';
import {
  importEntityProfileValue,
  loadStore,
  maskClientRecord,
  maskedProfileMessage,
} from '../domain/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type SeatAclContext,
} from '../module-contract/index.ts';
import { assertLoopbackCsrf, readJsonRequestBody } from './csrf.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function clientIdOf(raw: Record<string, unknown>): string {
  const clientId = raw['clientId'];
  if (typeof clientId !== 'string' || clientId.trim().length === 0) {
    throw new WorkpapersError('INVALID_INPUT', 'clientId is required to import an entity profile');
  }
  return clientId.trim();
}

function profilePayload(raw: Record<string, unknown>): unknown {
  const nested = raw['profile'];
  if (nested !== undefined) return nested;
  const rest: Record<string, unknown> = { ...raw };
  delete rest['clientId'];
  return rest;
}

function gateClient(seat: SeatAclContext, clientId: string, write: boolean): void {
  if (write) assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  else assertWorkpapersActionAllowed(seat.role, 'view_workpapers');
  assertClientAclAllowed(seat, clientId);
}

function errorStatus(err: unknown): number {
  if (err instanceof WorkpapersError && (err.code === 'ACL_DENIED' || err.code === 'UNAUTHORIZED')) {
    return HTTP_FORBIDDEN;
  }
  return HTTP_BAD_REQUEST;
}

/** GET masked entity-profile metadata for an authorized client. */
export function handleEntityProfileGet(
  res: ServerResponse,
  dataDir: string,
  seat: SeatAclContext,
  clientId: string,
): void {
  if (clientId.trim().length === 0) {
    sendJson(res, HTTP_BAD_REQUEST, { error: 'client query parameter is required' });
    return;
  }
  gateClient(seat, clientId, false);
  const client = loadStore(dataDir).clients.find((row) => row.clientId === clientId);
  sendJson(res, HTTP_OK, { ok: true, clientId, client: client === undefined ? null : maskClientRecord(client) });
}

/** POST an entity-profile JSON document and persist masked client metadata. */
export async function handleEntityProfilePost(
  req: IncomingMessage,
  res: ServerResponse,
  dataDir: string,
  seat: SeatAclContext,
): Promise<void> {
  try {
    assertLoopbackCsrf(req, true);
    const parsed = await readJsonRequestBody(req);
    const clientId = clientIdOf(parsed);
    gateClient(seat, clientId, true);
    sendJson(res, HTTP_OK, importEntityProfileValue(dataDir, clientId, profilePayload(parsed)));
  } catch (err: unknown) {
    const message = err instanceof Error ? maskedProfileMessage(err.message) : 'Import failed';
    sendJson(res, errorStatus(err), { error: message });
  }
}
