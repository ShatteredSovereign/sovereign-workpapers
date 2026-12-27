/**
 * Fail-closed JSON shape checks for entity-profile documents.
 */
import { fail } from '../core/index.ts';

const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** True when `value` is a non-array object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Rejects non-object / null roots. */
export function asProfileRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) fail('INVALID_INPUT', 'entity-profile.json must be a JSON object.');
  return value;
}

function rejectKey(key: string): void {
  if (DANGEROUS_KEYS.has(key)) fail('INVALID_INPUT', 'entity-profile.json contains a reserved key.');
}

function walkValue(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) walkValue(item);
    return;
  }
  if (!isRecord(value)) return;
  walkForbiddenKeys(value);
}

/** Recursively rejects prototype-pollution keys on objects and nested values. */
export function walkForbiddenKeys(value: unknown): void {
  const rec = asProfileRecord(value);
  for (const key of Object.keys(rec)) {
    rejectKey(key);
    walkValue(rec[key]);
  }
}

function writeSafeProperty(target: Record<string, unknown>, key: string, next: unknown): void {
  if (DANGEROUS_KEYS.has(key)) return;
  Object.defineProperty(target, key, {
    value: next,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function cloneUnknown(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => cloneUnknown(item));
  if (isRecord(value)) return cloneProfileRecord(value);
  return value;
}

/** Deep-clones a JSON object while dropping reserved keys. */
export function cloneProfileRecord(value: unknown): Record<string, unknown> {
  const rec = asProfileRecord(value);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (!Object.hasOwn(rec, key)) continue;
    writeSafeProperty(out, key, cloneUnknown(rec[key]));
  }
  return out;
}
