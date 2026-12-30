/**
 * Register a Workpapers-native client so a Workpapers-only firm can start
 * custom sheets without Sovereign Accounting. Restricted seats cannot create
 * clients or grant themselves access to a client they were not assigned.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  assertInsideRoot,
  assertNonEmptyText,
  ensureSafeDir,
  fail,
  sanitizeUntrustedText,
} from '../core/index.ts';
import {
  assertWorkpapersActionAllowed,
  canPerformWorkpapersAction,
  isUnrestrictedSeat,
  type SeatAclContext,
} from '../module-contract/index.ts';
import { appendAuditEntry } from './audit.ts';
import type { ClientRecord } from './intake-routing.ts';
import { assertSafeSheetId } from './sheets/limits.ts';
import { loadStore, saveStore } from './store.ts';
import { mergeWorkspaceClients } from './workspace-clients.ts';

const MAX_CLIENT_NAME = 120;
const MAX_CLIENT_ID = 64;
const MAX_WORKSPACE_CLIENTS = 2_000;
const ASCII_DIGIT_MIN = 48;
const ASCII_DIGIT_MAX = 57;
const ASCII_LOWER_MIN = 97;
const ASCII_LOWER_MAX = 122;
const COMBINING_MARK_RE = /\p{M}/u;

/** Input for registering a Workpapers-native client. */
export interface RegisterClientInput {
  readonly displayName: string;
  readonly clientId?: string;
}

/** True when this seat may add a client inside Workpapers. */
export function canRegisterWorkspaceClient(seat: SeatAclContext): boolean {
  return isUnrestrictedSeat(seat) && canPerformWorkpapersAction(seat.role, 'manage_clients');
}

/** Fail closed unless the seat is unrestricted and allowed to manage clients. */
export function assertCanRegisterWorkspaceClient(seat: SeatAclContext): void {
  if (!isUnrestrictedSeat(seat)) {
    fail('ACL_DENIED', 'This seat cannot add clients. Ask the firm owner to assign clients.');
  }
  assertWorkpapersActionAllowed(seat.role, 'manage_clients');
}

function isAsciiAlnum(code: number): boolean {
  return (code >= ASCII_LOWER_MIN && code <= ASCII_LOWER_MAX) || (code >= ASCII_DIGIT_MIN && code <= ASCII_DIGIT_MAX);
}

function appendSlugChar(out: string, pendingDash: boolean, ch: string): { out: string; pendingDash: boolean } {
  if (COMBINING_MARK_RE.test(ch)) return { out, pendingDash };
  if (!isAsciiAlnum(ch.charCodeAt(0))) return { out, pendingDash: out.length > 0 };
  const next = pendingDash && out.length > 0 ? out + '-' + ch : out + ch;
  return { out: next, pendingDash: false };
}

/** Build a lowercase filesystem-safe client ID from a display name. */
export function slugClientIdFromName(displayName: string): string {
  const folded = displayName.normalize('NFKD').toLowerCase();
  let out = '';
  let pendingDash = false;
  for (let i = 0; i < folded.length && out.length < MAX_CLIENT_ID; i++) {
    const next = appendSlugChar(out, pendingDash, folded[i] ?? '');
    out = next.out;
    pendingDash = next.pendingDash;
  }
  return out.slice(0, MAX_CLIENT_ID);
}

function cleanDisplayName(raw: string): string {
  const report = sanitizeUntrustedText(raw, false);
  return assertNonEmptyText(report.sanitized, 'client name', MAX_CLIENT_NAME);
}

function resolveClientId(displayName: string, requested: string | undefined): string {
  if (requested !== undefined && requested.trim() !== '') {
    return assertSafeSheetId(requested.trim(), 'clientId');
  }
  const slug = slugClientIdFromName(displayName);
  if (slug.length === 0) {
    fail('INVALID_INPUT', 'Enter a short client ID using letters or numbers');
  }
  return assertSafeSheetId(slug, 'clientId');
}

function clientIdTaken(existing: readonly ClientRecord[], clientId: string): boolean {
  const needle = clientId.toLowerCase();
  return existing.some((row) => row.clientId.toLowerCase() === needle);
}

function persistRegisteredClient(dataDir: string, record: ClientRecord, seatId: string): void {
  const store = loadStore(dataDir);
  store.clients.push(record);
  const root = ensureSafeDir(dataDir);
  ensureSafeDir(assertInsideRoot(root, join('clients', record.clientId)));
  appendAuditEntry(store.auditLog, {
    seatId,
    action: 'CLIENT_REGISTERED',
    clientId: record.clientId,
    sha256: createHash('sha256').update(record.clientId + '\n' + record.displayName, 'utf8').digest('hex'),
    detail: 'Registered client ' + record.displayName,
  });
  saveStore(dataDir, store);
}

/**
 * Persist a new workspace client. Duplicate IDs, Accounting clients, and
 * restricted seats fail closed. Creating a client never widens a restricted ACL.
 */
export function registerWorkspaceClient(
  dataDir: string,
  seat: SeatAclContext,
  input: RegisterClientInput,
): ClientRecord {
  assertCanRegisterWorkspaceClient(seat);
  const displayName = cleanDisplayName(input.displayName);
  const clientId = resolveClientId(displayName, input.clientId);
  const existing = mergeWorkspaceClients(loadStore(dataDir), dataDir);
  if (existing.length >= MAX_WORKSPACE_CLIENTS) {
    fail('INVALID_INPUT', 'This workspace already has the maximum number of clients');
  }
  if (clientIdTaken(existing, clientId)) {
    fail('INVALID_INPUT', 'A client with ID "' + clientId + '" already exists');
  }
  const record: ClientRecord = { clientId, displayName };
  persistRegisteredClient(dataDir, record, seat.seatId);
  return record;
}
