/**
 * Lossless additive schema migration for workpapers stores and binder records.
 * Unknown fields survive version updates.
 */
import { fail } from '../core/index.ts';

const STORE_SCHEMA_V1 = '1.0.0';
const STORE_SCHEMA_V11 = '1.1.0';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function copyUnknown(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) fail('INVALID_INPUT', 'Forbidden JSON key: ' + key);
    out[key] = raw[key];
  }
  return out;
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const out: unknown[] = [];
  for (const item of value) out.push(item);
  return out;
}

/** Accept 1.0.0 and additive 1.x store schemas; fail closed otherwise. */
export function assertAdditiveStoreSchema(version: unknown): string {
  if (version === STORE_SCHEMA_V1 || version === STORE_SCHEMA_V11) return version;
  if (typeof version === 'string' && version.startsWith('1.')) return version;
  fail('INVALID_INPUT', 'Unsupported or corrupted workpapers store schema');
}

/** Lossless additive migration that preserves unknown store and nested fields. */
export function migrateWorkpapersStore(raw: unknown): Record<string, unknown> {
  if (!isPlainObject(raw)) fail('INVALID_INPUT', 'Unsupported or corrupted workpapers store schema');
  assertAdditiveStoreSchema(raw['schemaVersion']);
  const next = copyUnknown(raw);
  next['schemaVersion'] = STORE_SCHEMA_V11;
  next['clients'] = asArray(raw['clients']);
  next['engagements'] = asArray(raw['engagements']).map((row) => migrateBinderEngagement(row));
  next['customSheets'] = asArray(raw['customSheets']);
  next['tickmarks'] = asArray(raw['tickmarks']);
  next['reviewNotes'] = asArray(raw['reviewNotes']);
  next['sudSchedules'] = asArray(raw['sudSchedules']);
  next['trialBalance'] = asArray(raw['trialBalance']);
  return next;
}

/** Preserve unknown fields on one engagement record during additive migration. */
export function migrateBinderEngagement(raw: unknown): Record<string, unknown> {
  if (!isPlainObject(raw)) fail('INVALID_INPUT', 'Unsupported or corrupted engagement schema');
  return copyUnknown(raw);
}
