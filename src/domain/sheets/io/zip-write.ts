/**
 * Minimal deterministic ZIP writer (deflate via node:zlib, CRC-32) for .xlsx export.
 */
import { crc32, deflateRawSync } from 'node:zlib';

/** One file to place in the archive. */
export interface ZipWriteEntry {
  readonly name: string;
  readonly data: Buffer;
}

const LH_COMP_SIZE = 18;
const LH_RAW_SIZE = 22;
const LH_NAME_LEN = 26;
const LH_EXTRA_LEN = 28;
const CH_COMP_SIZE = 20;
const CH_RAW_SIZE = 24;
const CH_NAME_LEN = 28;
const CH_LOCAL_OFFSET = 42;
const CENTRAL_HEADER_LEN = 46;
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const VERSION_NEEDED = 20;
const FLAG_UTF8 = 0x0800;
const METHOD_DEFLATE = 8;
const DOS_DATE_1980_01_01 = 0x0021;

interface PreparedEntry {
  readonly name: Buffer;
  readonly crc: number;
  readonly comp: Buffer;
  readonly rawSize: number;
  offset: number;
}

function prepare(entry: ZipWriteEntry): PreparedEntry {
  return {
    name: Buffer.from(entry.name, 'utf8'),
    crc: crc32(entry.data),
    comp: deflateRawSync(entry.data, { level: 9 }),
    rawSize: entry.data.length,
    offset: 0,
  };
}

function localHeader(e: PreparedEntry): Buffer {
  const h = Buffer.alloc(30);
  h.writeUInt32LE(SIG_LOCAL, 0);
  h.writeUInt16LE(VERSION_NEEDED, 4);
  h.writeUInt16LE(FLAG_UTF8, 6);
  h.writeUInt16LE(METHOD_DEFLATE, 8);
  h.writeUInt16LE(0, 10);
  h.writeUInt16LE(DOS_DATE_1980_01_01, 12);
  h.writeUInt32LE(e.crc, 14);
  h.writeUInt32LE(e.comp.length, LH_COMP_SIZE);
  h.writeUInt32LE(e.rawSize, LH_RAW_SIZE);
  h.writeUInt16LE(e.name.length, LH_NAME_LEN);
  h.writeUInt16LE(0, LH_EXTRA_LEN);
  return Buffer.concat([h, e.name, e.comp]);
}

function centralHeader(e: PreparedEntry): Buffer {
  const h = Buffer.alloc(CENTRAL_HEADER_LEN);
  h.writeUInt32LE(SIG_CENTRAL, 0);
  h.writeUInt16LE(VERSION_NEEDED, 4);
  h.writeUInt16LE(VERSION_NEEDED, 6);
  h.writeUInt16LE(FLAG_UTF8, 8);
  h.writeUInt16LE(METHOD_DEFLATE, 10);
  h.writeUInt16LE(0, 12);
  h.writeUInt16LE(DOS_DATE_1980_01_01, 14);
  h.writeUInt32LE(e.crc, 16);
  h.writeUInt32LE(e.comp.length, CH_COMP_SIZE);
  h.writeUInt32LE(e.rawSize, CH_RAW_SIZE);
  h.writeUInt16LE(e.name.length, CH_NAME_LEN);
  h.writeUInt32LE(e.offset, CH_LOCAL_OFFSET);
  return Buffer.concat([h, e.name]);
}

function endRecord(count: number, cdSize: number, cdOffset: number): Buffer {
  const h = Buffer.alloc(22);
  h.writeUInt32LE(SIG_EOCD, 0);
  h.writeUInt16LE(count, 8);
  h.writeUInt16LE(count, 10);
  h.writeUInt32LE(cdSize, 12);
  h.writeUInt32LE(cdOffset, 16);
  return h;
}

/** Build a ZIP archive from entries in the given order (deterministic bytes for identical input). */
export function writeZipArchive(entries: readonly ZipWriteEntry[]): Buffer {
  const prepared = entries.map(prepare);
  const parts: Buffer[] = [];
  let offset = 0;
  for (const e of prepared) {
    e.offset = offset;
    const part = localHeader(e);
    parts.push(part);
    offset += part.length;
  }
  const cdOffset = offset;
  const central = prepared.map(centralHeader);
  const cdSize = central.reduce((sum, b) => sum + b.length, 0);
  return Buffer.concat([...parts, ...central, endRecord(prepared.length, cdSize, cdOffset)]);
}
