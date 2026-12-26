/**
 * Zero-SaaS Encrypted Client Document Drop (AES-256-GCM + scrypt + SHA-256 tamper-evident receipt).
 * Fail-closed expiry, passcode verification, and authenticated decryption using Node built-in node:crypto.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import {
  assertNonEmptyText,
  assertSafeId,
  fail,
  parseIsoTimestampMs,
} from '../core/index.ts';

const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const MIN_PASSCODE_LEN = 8;
const MAX_TITLE_LEN = 160;
const MAX_FILENAME_LEN = 160;
const DROP_ID_RANDOM_BYTES = 6;

/** Expiring client document drop request metadata. */
export interface DropRequest {
  readonly schema: 'sovereign.drop.request.v1';
  readonly dropId: string;
  readonly clientId: string;
  readonly title: string;
  readonly createdAtUtc: string;
  readonly expiresAtUtc: string;
  readonly passcodeSaltHex: string;
  readonly passcodeHashHex: string;
}

/** Authenticated AES-256-GCM encrypted drop envelope with tamper-evident SHA-256 receipt. */
export interface SealedDropEnvelope {
  readonly schema: 'sovereign.drop.envelope.v1';
  readonly dropId: string;
  readonly clientId: string;
  readonly fileName: string;
  readonly sealedAtUtc: string;
  readonly expiresAtUtc: string;
  readonly saltHex: string;
  readonly ivHex: string;
  readonly authTagHex: string;
  readonly ciphertextBase64: string;
  readonly plaintextSha256: string;
  readonly receiptSha256: string;
}

/** Result of opening and verifying a sealed drop envelope. */
export interface OpenedDropResult {
  readonly dropId: string;
  readonly clientId: string;
  readonly fileName: string;
  readonly plaintext: Buffer;
  readonly plaintextSha256: string;
  readonly receiptSha256: string;
}

function deriveKey(passcode: string, salt: Buffer): Buffer {
  return scryptSync(passcode, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
}

function assertPasscodeFormat(passcode: string): void {
  if (passcode.length < MIN_PASSCODE_LEN) {
    fail('INVALID_INPUT', `Passcode must be at least ${MIN_PASSCODE_LEN} characters`);
  }
}

function assertNotExpired(expiresAtUtc: string, nowMs: number): void {
  const expMs = parseIsoTimestampMs(expiresAtUtc, 'expiresAtUtc');
  if (!Number.isFinite(nowMs) || nowMs > expMs) {
    fail('DROP_EXPIRED', `Client document drop expired at ${expiresAtUtc}`);
  }
}

function computeReceiptSha256(fields: Omit<SealedDropEnvelope, 'receiptSha256'>): string {
  const canonical = JSON.stringify({
    schema: fields.schema,
    dropId: fields.dropId,
    clientId: fields.clientId,
    fileName: fields.fileName,
    sealedAtUtc: fields.sealedAtUtc,
    expiresAtUtc: fields.expiresAtUtc,
    saltHex: fields.saltHex,
    ivHex: fields.ivHex,
    authTagHex: fields.authTagHex,
    ciphertextBase64: fields.ciphertextBase64,
    plaintextSha256: fields.plaintextSha256,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function buildAad(dropId: string, clientId: string, fileName: string): Buffer {
  return Buffer.from(`${dropId}|${clientId}|${fileName}`, 'utf8');
}

/** Create an expiring client document drop request with scrypt-hashed passcode. */
export function createDropRequest(input: {
  readonly dropId?: string;
  readonly clientId: string;
  readonly title: string;
  readonly passcode: string;
  readonly expiresAtUtc: string;
  readonly nowUtc?: string;
}): DropRequest {
  assertPasscodeFormat(input.passcode);
  const clientId = assertSafeId(input.clientId, 'clientId');
  const title = assertNonEmptyText(input.title, 'title', MAX_TITLE_LEN);
  const createdAtUtc = input.nowUtc ?? new Date().toISOString();
  const createdMs = parseIsoTimestampMs(createdAtUtc, 'createdAtUtc');
  const expiresMs = parseIsoTimestampMs(input.expiresAtUtc, 'expiresAtUtc');
  if (expiresMs <= createdMs) {
    fail('INVALID_INPUT', 'expiresAtUtc must be after createdAtUtc');
  }
  const dropId = assertSafeId(input.dropId ?? `drop-${randomBytes(DROP_ID_RANDOM_BYTES).toString('hex')}`, 'dropId');
  const salt = randomBytes(SALT_LEN);
  const hash = deriveKey(input.passcode, salt);
  return {
    schema: 'sovereign.drop.request.v1',
    dropId,
    clientId,
    title,
    createdAtUtc,
    expiresAtUtc: input.expiresAtUtc,
    passcodeSaltHex: salt.toString('hex'),
    passcodeHashHex: hash.toString('hex'),
  };
}

/** Verify a drop request passcode using constant-time comparison. */
export function verifyDropPasscode(request: DropRequest, passcode: string): boolean {
  const salt = Buffer.from(request.passcodeSaltHex, 'hex');
  const expected = Buffer.from(request.passcodeHashHex, 'hex');
  const actual = deriveKey(passcode, salt);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** Seal a client document into an AES-256-GCM authenticated envelope with SHA-256 receipt proof. */
export function sealDropEnvelope(input: {
  readonly request: DropRequest;
  readonly fileName: string;
  readonly payload: Buffer | string;
  readonly passcode: string;
  readonly nowMs?: number;
}): SealedDropEnvelope {
  const nowMs = input.nowMs ?? Date.now();
  assertNotExpired(input.request.expiresAtUtc, nowMs);
  if (!verifyDropPasscode(input.request, input.passcode)) {
    fail('DROP_AUTH_FAILED', 'Invalid drop passcode');
  }
  const fileName = assertNonEmptyText(input.fileName, 'fileName', MAX_FILENAME_LEN);
  const plaintext = typeof input.payload === 'string' ? Buffer.from(input.payload, 'utf8') : input.payload;
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = deriveKey(input.passcode, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(buildAad(input.request.dropId, input.request.clientId, fileName));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const base: Omit<SealedDropEnvelope, 'receiptSha256'> = {
    schema: 'sovereign.drop.envelope.v1',
    dropId: input.request.dropId,
    clientId: input.request.clientId,
    fileName,
    sealedAtUtc: new Date(nowMs).toISOString(),
    expiresAtUtc: input.request.expiresAtUtc,
    saltHex: salt.toString('hex'),
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextBase64: encrypted.toString('base64'),
    plaintextSha256: createHash('sha256').update(plaintext).digest('hex'),
  };
  return { ...base, receiptSha256: computeReceiptSha256(base) };
}

/** Verify receipt integrity, expiry, and passcode, then decrypt an AES-256-GCM drop envelope. */
export function openDropEnvelope(input: {
  readonly envelope: SealedDropEnvelope;
  readonly passcode: string;
  readonly nowMs?: number;
}): OpenedDropResult {
  const nowMs = input.nowMs ?? Date.now();
  assertNotExpired(input.envelope.expiresAtUtc, nowMs);
  const { receiptSha256, ...rest } = input.envelope;
  if (computeReceiptSha256(rest) !== receiptSha256) {
    fail('DROP_TAMPERED', 'Envelope receipt SHA-256 verification failed');
  }
  const salt = Buffer.from(input.envelope.saltHex, 'hex');
  const iv = Buffer.from(input.envelope.ivHex, 'hex');
  const authTag = Buffer.from(input.envelope.authTagHex, 'hex');
  const ciphertext = Buffer.from(input.envelope.ciphertextBase64, 'base64');
  const key = deriveKey(input.passcode, salt);
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(buildAad(input.envelope.dropId, input.envelope.clientId, input.envelope.fileName));
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    fail('DROP_AUTH_FAILED', 'Decryption failed: invalid passcode or tampered ciphertext');
  }
  const actualSha = createHash('sha256').update(plaintext).digest('hex');
  if (actualSha !== input.envelope.plaintextSha256) {
    fail('DROP_TAMPERED', 'Decrypted plaintext SHA-256 mismatch');
  }
  return {
    dropId: input.envelope.dropId,
    clientId: input.envelope.clientId,
    fileName: input.envelope.fileName,
    plaintext,
    plaintextSha256: actualSha,
    receiptSha256,
  };
}
