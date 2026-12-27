/**
 * Strict clientId scoping for YoY binder records.
 * Untagged legacy rows stay excluded unless the caller opts in.
 */
import { assertSafeId, fail } from '../core/index.ts';

/** Optional client / engagement tags carried on binder records. */
export interface ClientBinderTags {
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly fileId?: string;
}

/** Filter options for client-scoped queries. */
export interface ClientScopeOptions {
  readonly includeUntagged?: boolean;
}

function taggedClientId(record: ClientBinderTags): string | undefined {
  const raw = record.clientId;
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  return raw;
}

/** True when a record belongs to clientId under the exact-match isolation rule. */
export function recordMatchesClient(
  record: ClientBinderTags,
  clientId: string,
  options?: ClientScopeOptions,
): boolean {
  const tagged = taggedClientId(record);
  if (tagged === undefined) return options?.includeUntagged === true;
  return tagged === clientId;
}

/** Filter records strictly by clientId; untagged rows require an explicit opt-in. */
export function filterRecordsByClientId<T extends ClientBinderTags>(
  records: readonly T[],
  clientId: string,
  options?: ClientScopeOptions,
): T[] {
  const safeClient = assertSafeId(clientId, 'clientId');
  return records.filter((record) => recordMatchesClient(record, safeClient, options));
}

/** Dual-key lookup: both engagement/file id AND clientId must match. */
export function findDualKeyRecord<T extends ClientBinderTags>(
  records: readonly T[],
  clientId: string,
  engagementOrFileId: string,
): T | undefined {
  const safeClient = assertSafeId(clientId, 'clientId');
  const safeId = assertSafeId(engagementOrFileId, 'engagementId');
  return records.find((record) => dualKeyHit(record, safeClient, safeId));
}

function dualKeyHit(record: ClientBinderTags, clientId: string, engagementOrFileId: string): boolean {
  if (record.clientId !== clientId) return false;
  return recordEngagementKey(record) === engagementOrFileId;
}

/** Refuse to overwrite or relabel a record that already belongs to another client. */
export function assertNoCrossClientRelabel(
  existing: ClientBinderTags | undefined,
  nextClientId: string,
): void {
  if (existing === undefined) return;
  const tagged = taggedClientId(existing);
  if (tagged === undefined) return;
  if (tagged !== nextClientId) {
    fail('ACL_DENIED', 'Refusing to relabel a record that belongs to another client');
  }
}

/** Resolve the engagement/file identifier used by dual-key lookups. */
export function recordEngagementKey(record: ClientBinderTags): string | undefined {
  if (typeof record.engagementId === 'string' && record.engagementId.length > 0) return record.engagementId;
  if (typeof record.fileId === 'string' && record.fileId.length > 0) return record.fileId;
  return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nestedClientId(value: unknown): string | undefined {
  if (!isPlainObject(value)) return undefined;
  const raw = value['clientId'];
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

function isForeignTagged(value: unknown, clientId: string): boolean {
  const tagged = nestedClientId(value);
  return tagged !== undefined && tagged !== clientId;
}

function isolateArrayRecords(value: readonly unknown[], clientId: string): unknown[] {
  return value
    .filter((item) => !isForeignTagged(item, clientId))
    .map((item) => isolateNestedClientRecords(item, clientId));
}

function isolateObjectRecords(value: Record<string, unknown>, clientId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const isolated = isolateObjectField(value[key], clientId);
    if (isolated !== undefined) out[key] = isolated;
  }
  return out;
}

/** Drop nested records tagged with a different clientId; untagged rows stay. */
export function isolateNestedClientRecords(value: unknown, clientId: string): unknown {
  if (Array.isArray(value)) return isolateArrayRecords(value, clientId);
  if (!isPlainObject(value)) return value;
  return isolateObjectRecords(value, clientId);
}

function isolateObjectField(value: unknown, clientId: string): unknown {
  if (isForeignTagged(value, clientId)) return undefined;
  return isolateNestedClientRecords(value, clientId);
}

/** Isolate nested client-tagged records on one engagement binder. */
export function isolateEngagementForClient<T>(engagement: T, clientId: string): T {
  return isolateNestedClientRecords(engagement, clientId) as T;
}
