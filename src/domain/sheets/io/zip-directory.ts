/**
 * ZIP end-of-central-directory and entry-name validation for the guarded .xlsx reader (WP-CS-17).
 */
import { fail } from '../../../core/index.ts';

const BYTES_PER_MIB = 1024 * 1024;

/** ZIP structural constants (signatures, fixed header sizes, and safety limits). */
export const ZIP = {
  SIG_LOCAL: 0x04034b50,
  SIG_CENTRAL: 0x02014b50,
  SIG_EOCD: 0x06054b50,
  SIG_ZIP64_LOCATOR: 0x07064b50,
  EOCD_MIN: 22,
  EOCD_COMMENT_LEN_OFFSET: 20,
  ZIP64_LOCATOR_SIZE: 20,
  MAX_COMMENT: 0xffff,
  CENTRAL_FIXED: 46,
  LOCAL_FIXED: 30,
  MAX_ENTRIES: 2_000,

  MAX_TOTAL_INFLATED: 100 * BYTES_PER_MIB,
  MAX_RATIO: 100,
  RATIO_SLACK: 4096,
  METHOD_STORE: 0,
  METHOD_DEFLATE: 8,
  FLAG_ENCRYPTED: 0x0001,
  U32_MAX: 0xffffffff,
  U16_MAX: 0xffff,
  UNIX_SYMLINK_MODE: 0xa000,
} as const;


/** Fail closed with IMPORT_REJECTED. */
export function rejectZip(message: string): never {
  fail('IMPORT_REJECTED', message);
}

/** Read a little-endian uint16, rejecting truncation. */
export function u16(buf: Buffer, off: number): number {
  if (off < 0 || off + 2 > buf.length) rejectZip('Truncated ZIP archive');
  return buf.readUInt16LE(off);
}

/** Read a little-endian uint32, rejecting truncation. */
export function u32(buf: Buffer, off: number): number {
  if (off < 0 || off + 4 > buf.length) rejectZip('Truncated ZIP archive');
  return buf.readUInt32LE(off);
}

/** Reject non-ZIP, OLE2/legacy .xls, and truncated archives. */
export function assertZipMagic(buf: Buffer): void {
  if (buf.length >= 8 && buf.readUInt32LE(0) === 0xe011cfd0) {
    rejectZip('Password-protected or legacy .xls file; re-save as .xlsx');
  }
  if (buf.length < ZIP.EOCD_MIN || u32(buf, 0) !== ZIP.SIG_LOCAL) rejectZip('Not a ZIP/.xlsx archive (bad magic)');
}

function findEocd(buf: Buffer): number {
  const lowest = Math.max(0, buf.length - ZIP.EOCD_MIN - ZIP.MAX_COMMENT);
  for (let i = buf.length - ZIP.EOCD_MIN; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === ZIP.SIG_EOCD && i + ZIP.EOCD_MIN + buf.readUInt16LE(i + ZIP.EOCD_COMMENT_LEN_OFFSET) === buf.length) return i;
  }
  return rejectZip('Truncated or corrupt ZIP archive (no end record)');
}

function assertNotZip64Sizes(countMax: boolean, sizeMax: boolean): void {
  if (countMax || sizeMax) rejectZip('ZIP64 archives are not supported');
}

/** Locate and validate the end-of-central-directory record. */
export function readEocdInfo(buf: Buffer): { count: number; cdOffset: number; cdEnd: number } {
  const eocd = findEocd(buf);
  if (eocd >= ZIP.ZIP64_LOCATOR_SIZE && buf.readUInt32LE(eocd - ZIP.ZIP64_LOCATOR_SIZE) === ZIP.SIG_ZIP64_LOCATOR) rejectZip('ZIP64 archives are not supported');
  const count = u16(buf, eocd + 10);
  const cdSize = u32(buf, eocd + 12);
  const cdOffset = u32(buf, eocd + 16);
  assertNotZip64Sizes(count === ZIP.U16_MAX, cdSize === ZIP.U32_MAX || cdOffset === ZIP.U32_MAX);
  if (count > ZIP.MAX_ENTRIES) rejectZip('ZIP archive has too many entries (>' + String(ZIP.MAX_ENTRIES) + ')');
  if (u16(buf, eocd + 4) !== 0 || cdOffset + cdSize !== eocd) rejectZip('Corrupt ZIP central directory bounds');
  return { count, cdOffset, cdEnd: eocd };
}

/** Decode a ZIP entry name, rejecting invalid UTF-8 and NUL. */
export function decodeEntryName(raw: Buffer): string {
  const name = raw.toString('utf8');
  if (name.includes('\uFFFD') || name.includes('\0')) rejectZip('ZIP entry name is not valid UTF-8');
  return name;
}

/** Reject zip-slip paths: absolute, drive-letter, backslash, NUL, or '..' segments (FM-008). */
export function assertSafeZipEntryName(name: string): void {
  const segments = name.split('/');
  const unsafe =
    name.length === 0 ||
    name.startsWith('/') ||
    name.includes('\\') ||
    /^[A-Za-z]:/.test(name) ||
    segments.includes('..');
  if (unsafe) rejectZip('Unsafe ZIP entry path rejected: ' + JSON.stringify(name).slice(0, 120));
}

