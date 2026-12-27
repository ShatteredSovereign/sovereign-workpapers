/**
 * Reads and re-verifies a stored PII-free license activation record.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { KeyObject } from 'node:crypto';
import { parseJsonSafe, readBoundedUtf8 } from '../core/index.ts';
import { readVerifiedLicenseMeta, updateWindowThrough, workpapersGateFailure } from './product-entitlement.ts';
import {
  licensedStatus,
  licenseKeyFingerprint,
  tamperedStatus,
  todayIso,
  type ActiveLicenseStatus,
  type StoredLicenseFields,
} from './license-status.ts';
import { verifyLicenseEntitlement, type LicenseEntitlement } from './licensing.ts';

const ACTIVATION_FILE = 'license-activation.json';
const MAX_ACTIVATION_BYTES = 16 * 1024;

/** Absolute path of the local activation record. */
export function activationPath(dataDir: string): string {
  return join(dataDir, ACTIVATION_FILE);
}

function ownString(obj: object, name: string): string | null {
  if (!Object.hasOwn(obj, name)) return null;
  const value = (obj as { readonly [key: string]: unknown })[name];
  return typeof value === 'string' ? value : null;
}

function ownNullableString(obj: object, name: string): string | null | undefined {
  if (!Object.hasOwn(obj, name)) return undefined;
  const value = (obj as { readonly [key: string]: unknown })[name];
  if (value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** Parses stored JSON into fields, or null when the record is malformed. */
export function storedFieldsOf(raw: unknown): StoredLicenseFields | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const key = ownString(raw, 'licenseKey')?.trim() ?? '';
  if (key === '') return null;
  return {
    licenseKey: key,
    activatedAt: ownString(raw, 'activatedAt'),
    keyFingerprint: ownString(raw, 'keyFingerprint'),
    tier: ownString(raw, 'tier'),
    licenseType: ownString(raw, 'licenseType'),
    updatesUntil: ownNullableString(raw, 'updatesUntil'),
    snapshotBranch: ownNullableString(raw, 'snapshotBranch'),
  };
}

function requiredMismatch(stored: string | null, expected: string): boolean {
  return stored !== null && stored !== expected;
}

function optionalMismatch(stored: string | null | undefined, expected: string | null): boolean {
  return stored !== undefined && stored !== expected;
}

function metadataMismatch(fields: StoredLicenseFields, entitlement: LicenseEntitlement, window: string | null): boolean {
  if (requiredMismatch(fields.tier, entitlement.tier)) return true;
  if (requiredMismatch(fields.licenseType, entitlement.license_type)) return true;
  if (optionalMismatch(fields.updatesUntil, window)) return true;
  return optionalMismatch(fields.snapshotBranch, entitlement.snapshot_branch);
}

/** Loads the activation JSON, or a tamper marker when the file is unreadable. */
export function readActivation(dataDir: string): unknown {
  const path = activationPath(dataDir);
  if (!existsSync(path)) return null;
  try {
    return parseJsonSafe(readBoundedUtf8(path, MAX_ACTIVATION_BYTES));
  } catch {
    // intentional-fallback: unreadable, oversized, or invalid JSON is treated as a tampered activation record.
    return { tampered: true };
  }
}

function fingerprintMismatch(fields: StoredLicenseFields): boolean {
  return fields.keyFingerprint !== null && fields.keyFingerprint !== licenseKeyFingerprint(fields.licenseKey);
}

/** Re-verifies stored fields against the public key and returns a PII-free status. */
export function verifiedStoredStatus(
  fields: StoredLicenseFields,
  publicKey: string | KeyObject | null,
  today?: string,
): ActiveLicenseStatus {
  if (fingerprintMismatch(fields)) {
    return tamperedStatus('Stored license activation fingerprint does not match the signed key.');
  }
  if (publicKey === null) return tamperedStatus('Ed25519 license public key is not configured.');
  const verified = verifyLicenseEntitlement(fields.licenseKey, publicKey);
  if (!verified.ok) return tamperedStatus('Stored license key failed offline Ed25519 verification (' + verified.reason + ').');
  const meta = readVerifiedLicenseMeta(fields.licenseKey);
  if (meta === null || workpapersGateFailure(meta, verified.entitlement) !== null) {
    return tamperedStatus('Stored license key is not entitled for Sovereign Workpapers.');
  }
  const window = updateWindowThrough(verified.entitlement, meta);
  if (metadataMismatch(fields, verified.entitlement, window)) {
    return tamperedStatus('Stored license activation metadata does not match the signed key.');
  }
  return licensedStatus(fields, verified.entitlement, meta, todayIso(today));
}
