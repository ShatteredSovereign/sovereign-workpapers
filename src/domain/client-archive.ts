/**
 * SHA-256 client-binder archive export (`sovereign.workpapers.client-archive.v1`).
 */
import { createHash } from 'node:crypto';
import { assertSafeId, fail } from '../core/index.ts';
import {
  listClientCustomSheets,
  listClientEngagements,
  listClientReviewNotes,
  listClientSudSchedules,
  listClientTickmarks,
  listClientTrialBalances,
} from './client-query.ts';
import { isolateEngagementForClient } from './client-scope.ts';
import { maskSensitiveDeep } from './pii-mask.ts';
import type { WorkpapersStore } from './store.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sortUnknown(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortUnknown(item));
  if (!isPlainObject(value)) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    sorted[key] = sortUnknown(value[key]);
  }
  return sorted;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortUnknown(value));
}

/** SHA-256 hex digest of a canonical JSON payload. */
export function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

/** Canonical client-binder archive schema tag. */
export const CLIENT_ARCHIVE_SCHEMA = 'sovereign.workpapers.client-archive.v1';

/** One hashed artifact inside a client-binder archive. */
export interface ClientArchiveArtifact {
  readonly id: string;
  readonly kind: string;
  readonly sha256: string;
  readonly payload: unknown;
}

/** Exported client-binder archive. */
export interface ClientWorkpapersArchive {
  readonly schema: typeof CLIENT_ARCHIVE_SCHEMA;
  readonly clientId: string;
  readonly masked: boolean;
  readonly artifacts: readonly ClientArchiveArtifact[];
  readonly manifestSha256: string;
}

/** Options for archive export. Masking is on by default. */
export interface ClientArchiveExportOptions {
  readonly mask?: boolean;
}

function artifact(id: string, kind: string, payload: unknown, mask: boolean): ClientArchiveArtifact {
  const body = mask ? maskSensitiveDeep(payload) : payload;
  return { id, kind, sha256: sha256Canonical(body), payload: body };
}

function manifestDigest(archive: Omit<ClientWorkpapersArchive, 'manifestSha256'>): string {
  return sha256Canonical({
    schema: archive.schema,
    clientId: archive.clientId,
    masked: archive.masked,
    artifacts: archive.artifacts.map((row) => ({ id: row.id, kind: row.kind, sha256: row.sha256 })),
  });
}

function collectArtifacts(store: WorkpapersStore, clientId: string, mask: boolean): ClientArchiveArtifact[] {
  const profile = store.clients.find((row) => row.clientId === clientId) ?? { clientId };
  return [
    artifact('profile', 'client-profile', profile, mask),
    artifact('engagements', 'engagements', listClientEngagements(store, clientId).map((row) => isolateEngagementForClient(row, clientId)), mask),
    artifact('trial-balance', 'trial-balance', listClientTrialBalances(store, clientId), mask),
    artifact('sheets', 'custom-sheets', listClientCustomSheets(store, clientId), mask),
    artifact('tickmarks', 'tickmarks', listClientTickmarks(store, clientId), mask),
    artifact('review-notes', 'review-notes', listClientReviewNotes(store, clientId), mask),
    artifact('sud', 'sud-schedules', listClientSudSchedules(store, clientId), mask),
  ];
}

/** Export a masked SHA-256 client-binder archive; unknown clients fail closed. */
export function exportClientWorkpapersArchive(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientArchiveExportOptions,
): ClientWorkpapersArchive {
  const safeClient = assertSafeId(clientId, 'clientId');
  if (listClientEngagements(store, safeClient).length === 0) {
    fail('NOT_FOUND', 'No engagements found for client archive export');
  }
  const mask = options?.mask !== false;
  const draft: Omit<ClientWorkpapersArchive, 'manifestSha256'> = {
    schema: CLIENT_ARCHIVE_SCHEMA,
    clientId: safeClient,
    masked: mask,
    artifacts: collectArtifacts(store, safeClient, mask),
  };
  return { ...draft, manifestSha256: manifestDigest(draft) };
}
