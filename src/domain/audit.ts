/**
 * SHA-256 hash-chained audit log stamped with seatId, workstation, sha256, and UTC ISO timestamp.
 */
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { assertNonEmptyText, assertSafeId } from '../core/index.ts';

/** Genesis previous-hash anchor for an empty audit chain. */
const SHA256_HEX_LEN = 64;
const MAX_WORKSTATION_LEN = 120;
const MAX_ACTION_LEN = 64;
const MAX_DETAIL_LEN = 400;
/** Genesis previous-hash anchor for an empty audit chain. */
export const AUDIT_GENESIS_HASH = '0'.repeat(SHA256_HEX_LEN);

/** Single tamper-evident audit entry. */
export interface AuditEntry {
  readonly index: number;
  readonly timestampUtc: string;
  readonly seatId: string;
  readonly workstation: string;
  readonly action: string;
  readonly clientId: string;
  readonly sha256: string;
  readonly detail: string;
  readonly prevHash: string;
  readonly entryHash: string;
}

/** Input payload for appending a new audit entry. */
export interface AuditAppendInput {
  readonly seatId: string;
  readonly action: string;
  readonly clientId: string;
  readonly sha256: string;
  readonly detail: string;
  readonly timestampUtc?: string;
  readonly workstation?: string;
}

function computeEntryHash(fields: Omit<AuditEntry, 'entryHash'>): string {
  const canonical = JSON.stringify({
    index: fields.index,
    timestampUtc: fields.timestampUtc,
    seatId: fields.seatId,
    workstation: fields.workstation,
    action: fields.action,
    clientId: fields.clientId,
    sha256: fields.sha256,
    detail: fields.detail,
    prevHash: fields.prevHash,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Append a hash-chained audit entry and return the new entry. */
export function appendAuditEntry(
  log: AuditEntry[],
  input: AuditAppendInput,
): AuditEntry {
  const prev = log[log.length - 1];
  const prevHash = prev !== undefined ? prev.entryHash : AUDIT_GENESIS_HASH;
  const base: Omit<AuditEntry, 'entryHash'> = {
    index: log.length,
    timestampUtc: input.timestampUtc ?? new Date().toISOString(),
    seatId: assertSafeId(input.seatId, 'seatId'),
    workstation: assertNonEmptyText(input.workstation ?? hostname(), 'workstation', MAX_WORKSTATION_LEN),
    action: assertNonEmptyText(input.action, 'action', MAX_ACTION_LEN),
    clientId: assertSafeId(input.clientId, 'clientId'),
    sha256: assertNonEmptyText(input.sha256, 'sha256', SHA256_HEX_LEN),
    detail: assertNonEmptyText(input.detail, 'detail', MAX_DETAIL_LEN),
    prevHash,
  };
  const entry: AuditEntry = { ...base, entryHash: computeEntryHash(base) };
  log.push(entry);
  return entry;
}

/** Verify full SHA-256 hash chain continuity across all audit entries. */
export function verifyAuditChain(log: readonly AuditEntry[]): boolean {
  let expectedPrev = AUDIT_GENESIS_HASH;
  for (let i = 0; i < log.length; i++) {
    const entry = log[i];
    if (entry === undefined) return false;
    if (entry.index !== i || entry.prevHash !== expectedPrev) return false;
    const { entryHash, ...rest } = entry;
    if (computeEntryHash(rest) !== entryHash) return false;
    expectedPrev = entryHash;
  }
  return true;
}
