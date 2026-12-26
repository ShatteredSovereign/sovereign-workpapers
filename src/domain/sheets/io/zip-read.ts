/**
 * Guarded ZIP reader for .xlsx import on node:zlib (WP-CS-17, FM-009, FM-027, FM-028).
 * Fail-closed on bombs, zip-slip paths, encryption, ZIP64, symlinks, CRC mismatch, and truncation.
 */
import { crc32, inflateRawSync } from 'node:zlib';
import { fail } from '../../../core/index.ts';
export { assertSafeZipEntryName } from './zip-directory.ts';
import { MAX_XLSX_BYTES } from './bytes-io.ts';
import { ZIP, assertSafeZipEntryName, assertZipMagic, decodeEntryName, readEocdInfo, rejectZip, u16, u32 } from './zip-directory.ts';

/** One extracted archive entry. */
export interface ZipEntry {
  readonly name: string;
  readonly data: Buffer;
}

const MADE_BY_UNIX = 3;
const ATTR_MODE_SHIFT = 16;
const CD = { FLAGS: 8, METHOD: 10, CRC: 16, COMP_SIZE: 20, RAW_SIZE: 24, EXTERNAL_ATTRS: 38, LOCAL_OFFSET: 42 } as const;

interface CentralRecord {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compSize: number;
  readonly rawSize: number;
  readonly localOffset: number;
  readonly unixMode: number;
}

function parseCentralRecord(buf: Buffer, pos: number, limit: number): { rec: CentralRecord; next: number } {
  if (pos + ZIP.CENTRAL_FIXED > limit || u32(buf, pos) !== ZIP.SIG_CENTRAL) rejectZip('Corrupt ZIP central directory entry');
  const nameLen = u16(buf, pos + 28);
  const extraLen = u16(buf, pos + 30);
  const commentLen = u16(buf, pos + 32);
  const madeBy = u16(buf, pos + 4) >>> 8;
  const end = pos + ZIP.CENTRAL_FIXED + nameLen + extraLen + commentLen;
  if (end > limit) rejectZip('Truncated ZIP central directory entry');
  const rec: CentralRecord = {
    name: decodeEntryName(buf.subarray(pos + ZIP.CENTRAL_FIXED, pos + ZIP.CENTRAL_FIXED + nameLen)),
    flags: u16(buf, pos + CD.FLAGS),
    method: u16(buf, pos + CD.METHOD),
    crc: u32(buf, pos + CD.CRC),
    compSize: u32(buf, pos + CD.COMP_SIZE),
    rawSize: u32(buf, pos + CD.RAW_SIZE),
    localOffset: u32(buf, pos + CD.LOCAL_OFFSET),
    unixMode: madeBy === MADE_BY_UNIX ? u32(buf, pos + CD.EXTERNAL_ATTRS) >>> ATTR_MODE_SHIFT : 0,
  };
  return { rec, next: end };
}

function readCentralRecords(buf: Buffer): CentralRecord[] {
  const { count, cdOffset, cdEnd: limit } = readEocdInfo(buf);
  const records: CentralRecord[] = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    const { rec, next } = parseCentralRecord(buf, pos, limit);
    records.push(rec);
    pos = next;
  }
  if (pos !== limit) rejectZip('Corrupt ZIP central directory size');
  return records;
}

function assertRecordAllowed(rec: CentralRecord): void {
  assertSafeZipEntryName(rec.name);
  if ((rec.flags & ZIP.FLAG_ENCRYPTED) !== 0) rejectZip('Encrypted ZIP entries are not supported');
  if ([rec.compSize, rec.rawSize, rec.localOffset].includes(ZIP.U32_MAX)) rejectZip('ZIP64 archives are not supported');
  if ((rec.unixMode & 0xf000) === ZIP.UNIX_SYMLINK_MODE) rejectZip('Symlink ZIP entries are rejected');
  if (rec.method !== ZIP.METHOD_STORE && rec.method !== ZIP.METHOD_DEFLATE) rejectZip('Unsupported ZIP compression method');
}

function locateEntryData(buf: Buffer, rec: CentralRecord, cdOffset: number): Buffer {
  const off = rec.localOffset;
  if (off + ZIP.LOCAL_FIXED > cdOffset || u32(buf, off) !== ZIP.SIG_LOCAL) rejectZip('Corrupt ZIP local header');
  const start = off + ZIP.LOCAL_FIXED + u16(buf, off + 26) + u16(buf, off + 28);
  const end = start + rec.compSize;
  if (end > cdOffset) rejectZip('Truncated ZIP entry data');
  return buf.subarray(start, end);
}

function inflateEntry(rec: CentralRecord, raw: Buffer, budget: number): Buffer {
  if (rec.method === ZIP.METHOD_STORE) {
    if (raw.length !== rec.rawSize) rejectZip('Corrupt stored ZIP entry size');
    return Buffer.from(raw);
  }
  const cap = Math.max(1, Math.min(rec.rawSize, budget));
  try {
    return inflateRawSync(raw, { maxOutputLength: cap });
  } catch {
    return rejectZip('ZIP entry failed to inflate or exceeded declared size (possible zip bomb)');
  }
}

interface ExtractState {
  total: number;
  readonly seen: Set<string>;
}

function extractRecord(buf: Buffer, rec: CentralRecord, cdOffset: number, state: ExtractState): ZipEntry | null {
  assertRecordAllowed(rec);
  if (state.seen.has(rec.name)) rejectZip('Duplicate ZIP entry name rejected');
  state.seen.add(rec.name);
  if (rec.rawSize > ZIP.MAX_RATIO * Math.max(rec.compSize, 1) + ZIP.RATIO_SLACK) rejectZip('ZIP entry compression ratio too high');
  if (state.total + rec.rawSize > ZIP.MAX_TOTAL_INFLATED) rejectZip('ZIP archive inflates beyond 100 MiB limit');
  const data = inflateEntry(rec, locateEntryData(buf, rec, cdOffset), ZIP.MAX_TOTAL_INFLATED - state.total);
  if (data.length !== rec.rawSize) rejectZip('ZIP entry size mismatch (corrupt archive)');
  if (crc32(data) !== rec.crc) rejectZip('ZIP entry CRC mismatch (corrupt archive)');
  state.total += data.length;
  return rec.name.endsWith('/') ? null : { name: rec.name, data };
}

/** Read every file entry of a ZIP archive under strict bomb/zip-slip guards (WP-CS-17). */
export function readZipEntries(buf: Buffer): ReadonlyMap<string, Buffer> {
  if (buf.length > MAX_XLSX_BYTES) fail('FILE_TOO_LARGE', 'Archive exceeds 20 MiB compressed limit');
  assertZipMagic(buf);
  const records = readCentralRecords(buf);
  const { cdOffset } = readEocdInfo(buf);
  const state: ExtractState = { total: 0, seen: new Set<string>() };
  const out = new Map<string, Buffer>();
  for (const rec of records) {
    const entry = extractRecord(buf, rec, cdOffset, state);
    if (entry !== null) out.set(entry.name, entry.data);
  }
  return out;
}
