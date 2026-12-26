/**
 * Hardened filesystem helpers: realpath containment (FM-008), cross-platform symlink rejection (FM-031),
 * atomic temp+fsync+rename writes (FM-006), bounded reads (FM-001), and prototype-pollution-safe JSON (FM-014).
 */
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fail } from './errors.ts';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Ensure directory exists and return its canonical realpath. */
export function ensureSafeDir(dirPath: string): string {
  const abs = resolve(dirPath);
  mkdirSync(abs, { recursive: true });
  return realpathSync(abs);
}

/** Assert targetPath resolves strictly inside rootDir (FM-008). */
export function assertInsideRoot(rootDir: string, relativeOrChild: string): string {
  const rootReal = realpathSync(resolve(rootDir));
  const candidate = resolve(rootReal, relativeOrChild);
  const prefix = rootReal.endsWith(sep) ? rootReal : `${rootReal}${sep}`;
  if (candidate !== rootReal && !candidate.startsWith(prefix)) {
    fail('PATH_TRAVERSAL', `Path escapes root directory: ${relativeOrChild}`);
  }
  return candidate;
}

/** Reject symlinks cross-platform (FM-031) and read a bounded UTF-8 file (FM-001). */
function readAllFromFd(fd: number, size: number): string {
  const buf = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const n = readSync(fd, buf, offset, size - offset, offset);
    if (n <= 0) break;
    offset += n;
  }
  return buf.subarray(0, offset).toString('utf8');
}

/** Reject symlinks cross-platform (FM-031) and read a bounded UTF-8 file (FM-001). */
export function readBoundedUtf8(filePath: string, maxBytes = DEFAULT_MAX_BYTES): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    fail('INVALID_INPUT', 'maxBytes must be a positive integer');
  }
  const abs = resolve(filePath);
  if (lstatSync(abs).isSymbolicLink()) fail('SYMLINK_REJECTED', `Symlink rejected: ${abs}`);
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(abs, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) fail('IO_ERROR', `Not a regular file: ${abs}`);
    if (st.size > maxBytes) fail('FILE_TOO_LARGE', `File exceeds ${maxBytes} bytes: ${abs}`);
    return readAllFromFd(fd, st.size);
  } finally {
    closeSync(fd);
  }
}

/** Write UTF-8 text atomically using temp-file + fsync + rename (FM-006). */
export function writeTextAtomic(filePath: string, content: string): void {
  const abs = resolve(filePath);
  const parent = dirname(abs);
  mkdirSync(parent, { recursive: true });
  const tmp = `${abs}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
  try {
    const buf = Buffer.from(content, 'utf8');
    let written = 0;
    while (written < buf.length) {
      written += writeSync(fd, buf, written, buf.length - written);
    }
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    unlinkSync(tmp);
    throw err;
  }
  closeSync(fd);
  renameSync(tmp, abs);
}

/** Write JSON atomically with trailing newline. */
export function writeJsonAtomic(filePath: string, value: unknown): void {
  writeTextAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function assertNoProtoKeys(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoProtoKeys(item);
    return;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) fail('INVALID_INPUT', `Forbidden JSON key: ${key}`);
    assertNoProtoKeys((value as Record<string, unknown>)[key]);
  }
}

/** Parse JSON safely while rejecting prototype-pollution keys (FM-014). */
export function parseJsonSafe(raw: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail('INVALID_INPUT', 'Malformed JSON payload');
  }
  assertNoProtoKeys(parsed);
  return parsed;
}
