/**
 * Bounded text extraction from ordinary text-based PDFs. Scanned image PDFs
 * fail closed with a clear OCR-out-of-scope message. No third-party parser.
 */
import { inflateSync } from 'node:zlib';
import { fail } from '../core/index.ts';

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_STREAMS = 400;
const MAX_INFLATED_STREAM = 2 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 1_000_000;
const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');

function assertPdfBytes(bytes: Buffer): void {
  if (bytes.length === 0) fail('INVALID_INPUT', 'PDF file is empty');
  if (bytes.length > MAX_PDF_BYTES) fail('FILE_TOO_LARGE', 'PDF exceeds 10 MiB limit');
  if (bytes.length < 5 || !bytes.subarray(0, 5).equals(PDF_MAGIC)) {
    fail('INVALID_INPUT', 'File is not a PDF');
  }
  const head = bytes.subarray(0, Math.min(bytes.length, 4096)).toString('latin1');
  if (head.includes('/Encrypt')) fail('INVALID_INPUT', 'Encrypted PDFs are not supported');
}

function inflatePdfStream(raw: Buffer): Buffer {
  try {
    return inflateSync(raw, { maxOutputLength: MAX_INFLATED_STREAM });
  } catch {
    fail('INVALID_INPUT', 'PDF stream is malformed or too large');
  }
}

const PDF_ESCAPES: ReadonlyMap<string, string> = new Map([
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
]);

function decodeEscapedChar(next: string): string {
  return PDF_ESCAPES.get(next) ?? next;
}

function decodePdfLiteral(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] ?? '';
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    out += decodeEscapedChar(raw[i] ?? '');
  }
  return out;
}

function collectTextOperators(content: string, into: string[]): void {
  const literal = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  let match = literal.exec(content);
  while (match !== null) {
    const inner = match[0].slice(1, match[0].lastIndexOf(')'));
    into.push(decodePdfLiteral(inner));
    match = literal.exec(content);
  }
}

function streamPayload(bytes: Buffer, start: number, end: number): Buffer {
  let from = start;
  if (bytes[from] === 0x0d && bytes[from + 1] === 0x0a) from += 2;
  else if (bytes[from] === 0x0a || bytes[from] === 0x0d) from += 1;
  return bytes.subarray(from, end);
}

function extractStreams(bytes: Buffer): string[] {
  const latin = bytes.toString('latin1');
  const chunks: string[] = [];
  let searchFrom = 0;
  let streams = 0;
  while (streams < MAX_PDF_STREAMS) {
    const start = latin.indexOf('stream', searchFrom);
    if (start < 0) break;
    const end = latin.indexOf('endstream', start + 6);
    if (end < 0) fail('INVALID_INPUT', 'PDF stream is truncated');
    const header = latin.slice(Math.max(0, start - 180), start);
    const payload = streamPayload(bytes, start + 6, end);
    const decoded = header.includes('/FlateDecode') ? inflatePdfStream(payload) : payload;
    chunks.push(decoded.toString('latin1'));
    streams += 1;
    searchFrom = end + 9;
  }
  if (latin.indexOf('stream', searchFrom) >= 0) fail('INVALID_INPUT', 'PDF has too many streams');
  return chunks;
}

/** Extract visible text from a text-based PDF, or fail closed for scans and bombs. */
export function extractPdfText(bytes: Buffer): string {
  assertPdfBytes(bytes);
  const pieces: string[] = [];
  for (const stream of extractStreams(bytes)) collectTextOperators(stream, pieces);
  const text = pieces.join('\n').trim();
  if (text.length === 0) {
    fail('INVALID_INPUT', 'This PDF has no extractable text. Scanned image PDFs need OCR, which is not supported. Use a text-based PDF, CSV, or Excel file.');
  }
  if (text.length > MAX_EXTRACTED_CHARS) fail('FILE_TOO_LARGE', 'PDF text exceeds the extract limit');
  return text;
}
