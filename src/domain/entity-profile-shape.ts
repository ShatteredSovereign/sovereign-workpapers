/**
 * Shared object, key, and field readers for sovereign.entity-profile.v1 documents.
 */
import { assertNonEmptyText, fail, stripBidiAndControl } from '../core/index.ts';

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LEN = 120;
const MAX_LINE_LEN = 120;
const MAX_CITY_LEN = 80;
const STATE_RE = /^[A-Z]{2}$/;
const POSTAL_RE = /^\d{5}(?:-\d{4})?$/;
const FYE_MD_RE = /^(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const FYE_ISO_RE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const EIN_RE = /^(?:\d{2}-\d{7}|\d{9})$/;
const METHODS: ReadonlySet<string> = new Set(['cash', 'accrual']);

/** Postal address carried on a shared entity profile. */
export interface EntityProfileAddress {
  readonly line1: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly line2?: string;
}

/** Require a JSON object and reject arrays or null. */
export function asProfileObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('INVALID_INPUT', label + ' must be a JSON object');
  }
  return value as Record<string, unknown>;
}

/** Walk nested JSON and reject prototype-pollution keys. */
export function walkForbiddenProfileKeys(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) walkForbiddenProfileKeys(item);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) fail('INVALID_INPUT', 'Forbidden JSON key: ' + key);
    walkForbiddenProfileKeys((value as Record<string, unknown>)[key]);
  }
}

/** Read an optional trimmed string field. */
export function optionalProfileString(raw: unknown, key: string): string | undefined {
  const value = asProfileObject(raw, 'entity-profile')[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') fail('INVALID_INPUT', key + ' must be a string');
  const cleaned = stripBidiAndControl(value);
  return cleaned.length === 0 ? undefined : cleaned;
}

/** Read a required trimmed string field. */
export function requiredProfileString(raw: unknown, key: string): string {
  const value = optionalProfileString(raw, key);
  if (value === undefined) fail('INVALID_INPUT', 'Missing required entity-profile field: ' + key);
  return value;
}

function firstPresent(src: unknown, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = optionalProfileString(src, key);
    if (value !== undefined) return value;
  }
  return undefined;
}

function requireAddressField(src: unknown, keys: readonly string[], label: string): string {
  const value = firstPresent(src, keys);
  if (value === undefined) fail('INVALID_INPUT', 'Missing required entity-profile field: ' + label);
  return value;
}

function addressSource(party: Record<string, unknown>): unknown {
  const nested = party['address'];
  return nested === undefined ? party : asProfileObject(nested, 'address');
}

/** Read a nested postal address using line1/postalCode, with street/zip aliases. */
export function readProfileAddress(raw: unknown): EntityProfileAddress {
  const src = addressSource(asProfileObject(raw, 'entity-profile'));
  const line2 = firstPresent(src, ['line2']);
  const state = requireAddressField(src, ['state'], 'state').toUpperCase();
  const postalCode = requireAddressField(src, ['postalCode', 'zip'], 'postalCode');
  if (!STATE_RE.test(state)) fail('INVALID_INPUT', 'state must be a 2-letter USPS code');
  if (!POSTAL_RE.test(postalCode)) fail('INVALID_INPUT', 'postalCode must be ZIP or ZIP+4');
  return {
    line1: assertNonEmptyText(requireAddressField(src, ['line1', 'street'], 'line1'), 'line1', MAX_LINE_LEN),
    city: assertNonEmptyText(requireAddressField(src, ['city'], 'city'), 'city', MAX_CITY_LEN),
    state,
    postalCode,
    ...(line2 !== undefined ? { line2: assertNonEmptyText(line2, 'line2', MAX_LINE_LEN) } : {}),
  };
}

/** Validate an optional profile email. */
export function optionalProfileEmail(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const email = assertNonEmptyText(raw, 'email', MAX_EMAIL_LEN);
  if (!EMAIL_PATTERN.test(email)) fail('INVALID_INPUT', 'email must be a valid address');
  return email;
}

/** Validate an optional EIN/TIN when present. */
export function optionalProfileEin(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (!EIN_RE.test(raw)) fail('INVALID_INPUT', 'ein must be XX-XXXXXXX or 9 digits');
  return raw;
}

/** Validate an optional fiscal year-end (MM-DD or YYYY-MM-DD). */
export function optionalFiscalYearEnd(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (!FYE_MD_RE.test(raw) && !FYE_ISO_RE.test(raw)) {
    fail('INVALID_INPUT', 'fiscalYearEnd must be MM-DD or YYYY-MM-DD');
  }
  return raw;
}

/** Validate an optional accounting method. */
export function optionalAccountingMethod(raw: string | undefined): 'cash' | 'accrual' | undefined {
  if (raw === undefined) return undefined;
  const method = raw.trim().toLowerCase();
  if (!METHODS.has(method)) fail('INVALID_INPUT', 'accountingMethod must be cash or accrual');
  return method as 'cash' | 'accrual';
}
