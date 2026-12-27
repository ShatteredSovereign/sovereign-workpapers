/**
 * Recursive deep masking of PII, TIN, and bank numbers in nested binder payloads.
 * Key matching is case-insensitive and ignores `_`/`-`; numeric and array values are covered.
 */
import { fail } from '../core/index.ts';
import {
  classifySensitiveKey,
  keyedValueHasUnmaskedPii,
  maskSensitiveKeyedValue,
  maskSensitiveText,
  textHasUnmaskedPii,
} from './pii-patterns.ts';

const MAX_MASK_DEPTH = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function skipKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

/** Recursively mask sensitive strings in objects, arrays, and nested workpaper payloads. */
export function maskSensitiveDeep(value: unknown, depth = 0): unknown {
  if (depth > MAX_MASK_DEPTH) fail('INVALID_INPUT', 'Archive payload exceeds mask depth');
  if (typeof value === 'string') return maskSensitiveText(value);
  if (Array.isArray(value)) return value.map((item) => maskSensitiveDeep(item, depth + 1));
  if (isPlainObject(value)) return maskObject(value, depth);
  return value;
}

function maskObject(value: Record<string, unknown>, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (skipKey(key)) continue;
    out[key] = maskObjectValue(key, value[key], depth);
  }
  return out;
}

function maskObjectValue(key: string, value: unknown, depth: number): unknown {
  const kind = classifySensitiveKey(key);
  if (kind !== undefined) return maskSensitiveKeyedValue(kind, value);
  return maskSensitiveDeep(value, depth + 1);
}

/** Recursively fail closed when any nested string still contains unmasked PII. */
export function assertNoUnmaskedPii(value: unknown, depth = 0): void {
  if (depth > MAX_MASK_DEPTH) fail('INVALID_INPUT', 'Archive payload exceeds mask depth');
  if (typeof value === 'string') {
    if (textHasUnmaskedPii(value)) fail('PII_UNMASKED', 'Masked archive still contains unmasked PII');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertNoUnmaskedPii(item, depth + 1);
    return;
  }
  if (isPlainObject(value)) assertObjectMasked(value, depth);
}

function assertObjectMasked(value: Record<string, unknown>, depth: number): void {
  for (const key of Object.keys(value)) {
    if (textHasUnmaskedPii(key)) fail('PII_UNMASKED', 'Masked archive still contains unmasked PII');
    assertKeyedOrNested(key, value[key], depth);
  }
}

function assertKeyedOrNested(key: string, value: unknown, depth: number): void {
  const kind = classifySensitiveKey(key);
  if (kind !== undefined && keyedValueHasUnmaskedPii(kind, value)) {
    fail('PII_UNMASKED', 'Masked archive still contains unmasked PII');
  }
  if (kind === undefined) assertNoUnmaskedPii(value, depth + 1);
}
