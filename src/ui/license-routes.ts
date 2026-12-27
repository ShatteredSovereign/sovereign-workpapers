/**
 * Local Web UI routes for offline license status and CSRF-protected activation.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WorkpapersError } from '../core/index.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
} from '../support/license-store.ts';
import { assertLoopbackCsrf, readJsonRequestBody } from './csrf.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;

/** Per-server license route context. */
export interface LicenseRouteContext {
  readonly dataDir: string;
  readonly licensePublicKey: string | null;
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
  if (err instanceof WorkpapersError && (err.code === 'UNAUTHORIZED' || err.code === 'ACL_DENIED')) {
    return HTTP_FORBIDDEN;
  }
  return HTTP_BAD_REQUEST;
}

function licenseKeyOf(raw: Record<string, unknown>): string {
  const key = raw['licenseKey'] ?? raw['key'];
  return typeof key === 'string' ? key : '';
}

/** GET `/api/license`: current PII-free activation status. */
export function handleLicenseGet(req: IncomingMessage, res: ServerResponse, ctx: LicenseRouteContext): void {
  try {
    assertLoopbackCsrf(req, false);
    sendJson(res, HTTP_OK, getActiveLicenseStatus(ctx.dataDir, ctx.licensePublicKey));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'License request failed';
    sendJson(res, errorStatus(err), { error: message });
  }
}

/** POST `/api/license`: verify and persist a SOV1 key offline. */
export async function handleLicensePost(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: LicenseRouteContext,
): Promise<void> {
  try {
    assertLoopbackCsrf(req, true);
    const parsed = await readJsonRequestBody(req);
    if (ctx.licensePublicKey === null) {
      throw new WorkpapersError('INVALID_INPUT', 'Ed25519 license public key is not configured.');
    }
    sendJson(res, HTTP_OK, activateLicenseKey(ctx.dataDir, licenseKeyOf(parsed), ctx.licensePublicKey));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'License request failed';
    sendJson(res, errorStatus(err), { error: message });
  }
}

/** DELETE `/api/license`: clear the local activation record. */
export async function handleLicenseDelete(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: LicenseRouteContext,
): Promise<void> {
  try {
    assertLoopbackCsrf(req, true);
    await readJsonRequestBody(req);
    sendJson(res, HTTP_OK, deactivateLicenseKey(ctx.dataDir));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'License request failed';
    sendJson(res, errorStatus(err), { error: message });
  }
}
