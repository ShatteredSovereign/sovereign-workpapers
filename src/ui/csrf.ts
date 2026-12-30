/**
 * Loopback-only CSRF, Host, Origin, Sec-Fetch-Site, and JSON Content-Type guards (WP-CS-08).
 */
import type { IncomingMessage } from 'node:http';
import { fail, parseJsonSafe, WorkpapersError } from '../core/index.ts';
import { isLoopbackHostHeader } from './loopback.ts';

/** Parsed JSON object body returned by readJsonRequestBody. */
export interface JsonRequestBody {
  readonly [key: string]: unknown;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\]|::1)(?::\d{1,5})?$/i;
const MUTATION_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** Return true for HTTP methods that mutate state. */
export function isMutationMethod(method: string | undefined): boolean {
  return method !== undefined && MUTATION_METHODS.has(method.toUpperCase());
}

function firstHeader(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();
  return undefined;
}

function assertLoopbackHost(host: string | undefined): string {
  if (host === undefined || !LOOPBACK_HOST_RE.test(host)) {
    fail('UNAUTHORIZED', 'Host header must be 127.0.0.1, localhost, or ::1');
  }
  return host;
}

function assertFetchSite(secFetchSite: string | undefined): void {
  if (secFetchSite === undefined) return;
  const lowered = secFetchSite.toLowerCase();
  if (lowered !== 'same-origin' && lowered !== 'none') {
    fail('UNAUTHORIZED', 'Cross-site request blocked');
  }
}

function assertSameOrigin(origin: string | undefined, host: string): void {
  if (origin === undefined) return;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    fail('UNAUTHORIZED', 'Invalid Origin header blocked');
  }
  if (parsed.protocol !== 'http:' || !isLoopbackHostHeader(parsed.host) || parsed.host.toLowerCase() !== host.toLowerCase()) {
    fail('UNAUTHORIZED', 'Cross-origin request blocked');
  }
}

function assertJsonContentType(contentType: string | undefined): void {
  if (contentType === undefined || !contentType.toLowerCase().startsWith('application/json')) {
    fail('UNAUTHORIZED', 'application/json Content-Type required for mutations');
  }
}

/** Fail-closed CSRF guard for loopback HTTP endpoints (Host + Sec-Fetch-Site + Origin + JSON). */
export function assertLoopbackCsrf(req: IncomingMessage, requireJsonBody: boolean): void {
  const host = assertLoopbackHost(firstHeader(req, 'host'));
  assertFetchSite(firstHeader(req, 'sec-fetch-site'));
  assertSameOrigin(firstHeader(req, 'origin'), host);
  if (requireJsonBody) {
    assertJsonContentType(firstHeader(req, 'content-type'));
  }
}

function readRawBodyUtf8(req: IncomingMessage): Promise<string> {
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

function parseJsonObjectText(raw: string): JsonRequestBody {
  if (raw.trim() === '') return {};
  const parsed: unknown = parseJsonSafe(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    fail('INVALID_INPUT', 'JSON object body required');
  }
  return parsed as JsonRequestBody;
}

/** Read and safely parse a bounded JSON request body (blocks prototype pollution keys). */
export async function readJsonRequestBody(req: IncomingMessage): Promise<JsonRequestBody> {
  const raw = await readRawBodyUtf8(req);
  return parseJsonObjectText(raw);
}

const XLSX_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
]);
const PDF_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'application/octet-stream',
]);

/** Fail-closed guard for binary .xlsx uploads: loopback Host/Origin/Sec-Fetch-Site + binary Content-Type. */
export function assertLoopbackBinaryCsrf(req: IncomingMessage): void {
  assertLoopbackCsrf(req, false);
  const contentType = (firstHeader(req, 'content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!XLSX_CONTENT_TYPES.has(contentType)) {
    fail('UNAUTHORIZED', 'Binary .xlsx upload requires an .xlsx or application/octet-stream Content-Type');
  }
}

/** Fail-closed guard for binary PDF uploads: loopback Host/Origin + PDF Content-Type. */
export function assertLoopbackPdfCsrf(req: IncomingMessage): void {
  assertLoopbackCsrf(req, false);
  const contentType = (firstHeader(req, 'content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!PDF_CONTENT_TYPES.has(contentType)) {
    fail('UNAUTHORIZED', 'Binary PDF upload requires a PDF or application/octet-stream Content-Type');
  }
}

/** True for sheet routes whose mutation body is a binary .xlsx upload. */
export function isBinaryUploadPath(pathname: string): boolean {
  return /^\/api\/clients\/[^/]+\/sheets(?:\/[^/]+)?\/import-xlsx$/.test(pathname);
}

function readRawBodyBytes(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        chunks.length = 0;
        req.resume();
        reject(new WorkpapersError('FILE_TOO_LARGE', 'Upload exceeds ' + String(maxBytes) + ' byte limit'));
        return;
      }
      if (chunks.length > 0 || total <= maxBytes) chunks.push(chunk);
    });
    req.on('end', () => { resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

/** Read a bounded binary request body (default 20 MiB .xlsx upload cap). */
export async function readBinaryRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const declared = Number(firstHeader(req, 'content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    fail('FILE_TOO_LARGE', 'Upload exceeds ' + String(maxBytes) + ' byte limit');
  }
  return readRawBodyBytes(req, maxBytes);
}
