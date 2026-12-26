/**
 * Bounded binary file reads (symlink-rejecting, FM-031) and atomic binary writes (FM-006)
 * for .xlsx import/export.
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
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fail } from '../../../core/index.ts';

const MIB = 1024 * 1024;

/** Maximum accepted compressed .xlsx upload size (20 MiB, spec 5.3/5.5). */
export const MAX_XLSX_BYTES = 20 * MIB;

function assertByteCap(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) fail('INVALID_INPUT', 'maxBytes must be a positive integer');
}

function readFdBytes(fd: number, size: number): Buffer {
  const buf = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const n = readSync(fd, buf, offset, size - offset, offset);
    if (n <= 0) break;
    offset += n;
  }
  return buf.subarray(0, offset);
}

/** Read a regular, non-symlink file fully, failing closed when it exceeds maxBytes (FM-001). */
export function readBoundedBytes(filePath: string, maxBytes: number = MAX_XLSX_BYTES): Buffer {
  assertByteCap(maxBytes);
  const abs = resolve(filePath);
  let isLink = false;
  try {
    isLink = lstatSync(abs).isSymbolicLink();
  } catch {
    fail('NOT_FOUND', 'File not found: ' + abs);
  }
  if (isLink) fail('SYMLINK_REJECTED', 'Symlink rejected: ' + abs);
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(abs, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) fail('IO_ERROR', 'Not a regular file: ' + abs);
    if (st.size > maxBytes) fail('FILE_TOO_LARGE', 'File exceeds ' + String(maxBytes) + ' bytes: ' + abs);
    return readFdBytes(fd, st.size);
  } finally {
    closeSync(fd);
  }
}

function writeAllSync(fd: number, buf: Buffer): void {
  let written = 0;
  while (written < buf.length) written += writeSync(fd, buf, written, buf.length - written);
}

/** Write binary content atomically via temp file + fsync + rename (FM-006). */
export function writeBytesAtomic(filePath: string, content: Buffer): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = abs + '.' + randomBytes(6).toString('hex') + '.tmp';
  const fd = openSync(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
  try {
    writeAllSync(fd, content);
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    unlinkSync(tmp);
    throw err;
  }
  closeSync(fd);
  renameSync(tmp, abs);
}
