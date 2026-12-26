/**
 * XML entity decoding for OOXML parts: only the five predefined entities and numeric character
 * references are accepted; any other entity (including DTD-declared ones) fails closed (XXE guard).
 */
import { fail } from '../../../core/index.ts';

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);
const MAX_CODE_POINT = 0x10ffff;

/** Fail closed with IMPORT_REJECTED for malformed or hostile XML. */
export function rejectXml(message: string): never {
  fail('IMPORT_REJECTED', 'XML rejected: ' + message);
}

function isValidCodePoint(cp: number): boolean {
  if (cp === 0 || cp > MAX_CODE_POINT) return false;
  return cp < 0xd800 || cp > 0xdfff;
}

function decodeNumericRef(body: string): string {
  const hex = ['#x', '#X'].some((p) => body.startsWith(p));
  const digits = body.slice(hex ? 2 : 1);
  const pattern = hex ? /^[0-9A-Fa-f]{1,6}$/ : /^\d{1,7}$/;
  if (!body.startsWith('#') || !pattern.test(digits)) rejectXml('unsupported entity &' + body.slice(0, 20) + ';');
  const cp = Number.parseInt(digits, hex ? 16 : 10);
  if (!isValidCodePoint(cp)) rejectXml('invalid character reference');
  return String.fromCodePoint(cp);
}

function decodeOneEntity(src: string, amp: number): { text: string; next: number } {
  const semi = src.indexOf(';', amp + 1);
  if (semi < 0 || semi - amp > 12) rejectXml('unterminated or oversized entity reference');
  const body = src.slice(amp + 1, semi);
  const named = NAMED_ENTITIES.get(body);
  if (named !== undefined) return { text: named, next: semi + 1 };
  return { text: decodeNumericRef(body), next: semi + 1 };
}

/** Decode the five predefined entities and numeric character references; reject anything else. */
export function decodeXmlText(raw: string): string {
  if (!raw.includes('&')) return raw;
  let out = '';
  let pos = 0;
  while (pos < raw.length) {
    const amp = raw.indexOf('&', pos);
    if (amp < 0) return out + raw.slice(pos);
    out += raw.slice(pos, amp);
    const decoded = decodeOneEntity(raw, amp);
    out += decoded.text;
    pos = decoded.next;
  }
  return out;
}

