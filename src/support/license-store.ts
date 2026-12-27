/**
 * Offline Ed25519 license activation store for Sovereign Workpapers.
 * Re-verifies the signature on every read, never returns the raw key or email,
 * and keeps perpetual fallback after the update window ends.
 */
import type { KeyObject } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { fail } from '../core/index.ts';
import { writeJsonAtomic } from '../core/index.ts';
import {
  issuedAtIsoDate,
  readVerifiedLicenseMeta,
  updateWindowThrough,
  workpapersGateFailure,
  type VerifiedLicenseMeta,
} from './product-entitlement.ts';
import {
  LICENSE_PERPETUAL_NOTICE,
  communityStatus,
  licenseKeyFingerprint,
  tamperedStatus,
  type ActiveLicenseStatus,
} from './license-status.ts';
import {
  activationPath,
  readActivation,
  storedFieldsOf,
  verifiedStoredStatus,
} from './license-store-read.ts';
import {
  verifyLicenseEntitlement,
  type EntitlementTier,
  type LicenseEntitlement,
  type LicenseType,
} from './licensing.ts';

export { LICENSE_PERPETUAL_NOTICE, licenseKeyFingerprint, type ActiveLicenseStatus } from './license-status.ts';

interface StoredActivation {
  readonly schemaVersion: '1.0.0';
  readonly licenseKey: string;
  readonly keyFingerprint: string;
  readonly tier: EntitlementTier;
  readonly seats: number | null;
  readonly modules: readonly string[];
  readonly licenseType: LicenseType;
  readonly updatesUntil: string | null;
  readonly issuedAt: string | null;
  readonly snapshotBranch: string | null;
  readonly productSku: string;
  readonly activatedAt: string;
  readonly perpetualFallbackGuaranteed: true;
}

function gateOrFail(key: string, entitlement: LicenseEntitlement): VerifiedLicenseMeta {
  const meta = readVerifiedLicenseMeta(key);
  if (meta === null) fail('INVALID_INPUT', 'Offline Ed25519 license verification failed: invalid_payload');
  const gate = workpapersGateFailure(meta, entitlement);
  if (gate !== null) fail('INVALID_INPUT', 'License key is not entitled for Sovereign Workpapers (' + gate + ').');
  return meta;
}

function verifiedKey(licenseKey: string, publicKey: string | KeyObject): {
  readonly entitlement: LicenseEntitlement;
  readonly meta: VerifiedLicenseMeta;
} {
  const trimmed = licenseKey.trim();
  if (trimmed === '') fail('INVALID_INPUT', 'License key must be a non-empty SOV1 string.');
  const verified = verifyLicenseEntitlement(trimmed, publicKey);
  if (!verified.ok) fail('INVALID_INPUT', 'Offline Ed25519 license verification failed: ' + verified.reason);
  return { entitlement: verified.entitlement, meta: gateOrFail(trimmed, verified.entitlement) };
}

function storedRecord(trimmed: string, entitlement: LicenseEntitlement, meta: VerifiedLicenseMeta): StoredActivation {
  return {
    schemaVersion: '1.0.0',
    licenseKey: trimmed,
    keyFingerprint: licenseKeyFingerprint(trimmed),
    tier: entitlement.tier,
    seats: meta.seats,
    modules: meta.modules,
    licenseType: entitlement.license_type,
    updatesUntil: updateWindowThrough(entitlement, meta),
    issuedAt: issuedAtIsoDate(meta.issuedAt),
    snapshotBranch: entitlement.snapshot_branch,
    productSku: meta.productSku,
    activatedAt: new Date().toISOString(),
    perpetualFallbackGuaranteed: true,
  };
}

function restrictActivationMode(path: string): void {
  try {
    chmodSync(path, 0o600);
  } catch {
    // intentional-fallback: Windows and some filesystems ignore POSIX modes.
  }
}

/** Verifies a signed key offline and writes the PII-free activation record. */
export function activateLicenseKey(
  dataDir: string,
  licenseKey: string,
  publicKey: string | KeyObject,
): ActiveLicenseStatus {
  const trimmed = licenseKey.trim();
  const verified = verifiedKey(trimmed, publicKey);
  mkdirSync(dataDir, { recursive: true });
  const path = activationPath(dataDir);
  writeJsonAtomic(path, storedRecord(trimmed, verified.entitlement, verified.meta));
  restrictActivationMode(path);
  return getActiveLicenseStatus(dataDir, publicKey);
}

/** Removes the local activation record and returns community status. */
export function deactivateLicenseKey(dataDir: string): ActiveLicenseStatus {
  const path = activationPath(dataDir);
  if (existsSync(path)) unlinkSync(path);
  return communityStatus(LICENSE_PERPETUAL_NOTICE);
}

/** Loads and cryptographically re-verifies the locally activated license. */
export function getActiveLicenseStatus(
  dataDir: string,
  publicKey: string | KeyObject | null,
  today?: string,
): ActiveLicenseStatus {
  const raw = readActivation(dataDir);
  if (raw === null) return communityStatus(LICENSE_PERPETUAL_NOTICE);
  try {
    const fields = storedFieldsOf(raw);
    if (fields === null) return tamperedStatus('Stored license activation record is malformed; re-activate with a valid SOV1 key.');
    return verifiedStoredStatus(fields, publicKey, today);
  } catch {
    // intentional-fallback: prototype-pollution keys or unreadable fields are treated as tampering.
    return tamperedStatus('Stored license activation record is malformed; re-activate with a valid SOV1 key.');
  }
}
