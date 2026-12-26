/**
 * Fail-closed verifier for client-binder archives: SHA-256 integrity plus PII scan.
 */
import { fail } from '../core/index.ts';
import { sha256Canonical } from './client-archive.ts';
import { CLIENT_ARCHIVE_SCHEMA, type ClientArchiveArtifact, type ClientWorkpapersArchive } from './client-archive.ts';
import { assertNoUnmaskedPii } from './pii-mask.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readArtifact(raw: unknown): ClientArchiveArtifact {
  if (!isPlainObject(raw)) fail('SCHEMA_MISMATCH', 'Archive artifact is not an object');
  if (typeof raw['id'] !== 'string' || typeof raw['kind'] !== 'string' || typeof raw['sha256'] !== 'string') {
    fail('SCHEMA_MISMATCH', 'Archive artifact is missing id, kind, or sha256');
  }
  return { id: raw['id'], kind: raw['kind'], sha256: raw['sha256'], payload: raw['payload'] };
}

function asArchive(raw: unknown): ClientWorkpapersArchive {
  if (!isPlainObject(raw)) fail('SCHEMA_MISMATCH', 'Archive payload is not an object');
  if (raw['schema'] !== CLIENT_ARCHIVE_SCHEMA) fail('SCHEMA_MISMATCH', 'Unsupported client archive schema');
  if (typeof raw['clientId'] !== 'string' || typeof raw['masked'] !== 'boolean') {
    fail('SCHEMA_MISMATCH', 'Archive is missing clientId or masked flag');
  }
  if (!Array.isArray(raw['artifacts']) || typeof raw['manifestSha256'] !== 'string') {
    fail('SCHEMA_MISMATCH', 'Archive is missing artifacts or manifest checksum');
  }
  return {
    schema: CLIENT_ARCHIVE_SCHEMA,
    clientId: raw['clientId'],
    masked: raw['masked'],
    artifacts: raw['artifacts'].map((item) => readArtifact(item)),
    manifestSha256: raw['manifestSha256'],
  };
}

function assertArtifactDigest(artifact: ClientArchiveArtifact): void {
  if (sha256Canonical(artifact.payload) !== artifact.sha256) {
    fail('ARCHIVE_TAMPERED', 'Artifact SHA-256 digest mismatch');
  }
}

function expectedManifest(archive: ClientWorkpapersArchive): string {
  return sha256Canonical({
    schema: archive.schema,
    clientId: archive.clientId,
    masked: archive.masked,
    artifacts: archive.artifacts.map((row) => ({ id: row.id, kind: row.kind, sha256: row.sha256 })),
  });
}

/** Verify canonical SHA-256 digests and, for masked archives, zero unmasked PII. */
export function verifyClientWorkpapersArchive(raw: unknown): ClientWorkpapersArchive {
  const archive = asArchive(raw);
  for (const artifact of archive.artifacts) assertArtifactDigest(artifact);
  if (expectedManifest(archive) !== archive.manifestSha256) {
    fail('ARCHIVE_TAMPERED', 'Manifest SHA-256 checksum mismatch');
  }
  if (archive.masked) {
    assertNoUnmaskedPii(archive.artifacts);
    assertNoUnmaskedPii(archive.clientId);
  }
  return archive;
}
