/**
 * Token reader helpers for the linear O(n) formula tokenizer.
 */
/** Formula token classification. */
export type TokenKind =
  | 'num' | 'str' | 'bool' | 'ident' | 'ref' | 'err'
  | 'op' | 'lparen' | 'rparen' | 'comma' | 'colon';

/** Single lexical token emitted by tokenizeFormula. */
export interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly sheet?: string;
}

/** Mutable scan cursor over a formula string. */
export interface TokenCursor {
  readonly src: string;
  pos: number;
}

const KNOWN_ERRORS: ReadonlySet<string> = new Set([
  '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CYCLE!', '#LIMIT!', '#NO_TB!', '#NO_DATA!',
]);
const REF_SHAPE_RE = /^\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,3}$/;

/** Return true if ch is an ASCII digit. */
export function isAsciiDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

/** Return true if ch can appear inside an identifier or A1 reference. */
export function isWordChar(ch: string): boolean {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || isAsciiDigit(ch) || ch === '_' || ch === '$';
}

/** Consume a contiguous word of identifier/ref characters. */
export function readWord(cur: TokenCursor): string {
  const start = cur.pos;
  while (cur.pos < cur.src.length && isWordChar(cur.src[cur.pos] ?? '')) cur.pos += 1;
  return cur.src.slice(start, cur.pos);
}

/** Consume a quoted string or quoted sheet name supporting doubled-quote escapes. */
export function readDelimited(cur: TokenCursor, quote: string): string | null {
  cur.pos += 1;
  let out = '';
  while (cur.pos < cur.src.length) {
    const ch = cur.src[cur.pos] ?? '';
    if (ch === quote && cur.src[cur.pos + 1] === quote) { out += quote; cur.pos += 2; continue; }
    if (ch === quote) { cur.pos += 1; return out; }
    out += ch;
    cur.pos += 1;
  }
  return null;
}

/** Consume '!<ref>' after a sheet name. */
export function readSheetRefAfterBang(cur: TokenCursor, sheet: string): Token | null {
  if (cur.src[cur.pos] !== '!') return null;
  cur.pos += 1;
  const ref = readWord(cur);
  return REF_SHAPE_RE.test(ref) ? { kind: 'ref', value: ref.toUpperCase(), sheet } : null;
}

/** Consume an unsigned decimal number literal. */
export function readNumberToken(cur: TokenCursor): Token {
  const start = cur.pos;
  let seenDot = false;
  while (cur.pos < cur.src.length) {
    const ch = cur.src[cur.pos] ?? '';
    if (isAsciiDigit(ch)) { cur.pos += 1; continue; }
    if (ch === '.' && !seenDot) { seenDot = true; cur.pos += 1; continue; }
    break;
  }
  return { kind: 'num', value: cur.src.slice(start, cur.pos) };
}

/** Consume a spreadsheet error literal such as #DIV/0! or #REF!. */
export function readErrorLiteral(cur: TokenCursor): Token | null {
  const start = cur.pos;
  cur.pos += 1;
  while (cur.pos < cur.src.length && /[A-Za-z0-9_/]/.test(cur.src[cur.pos] ?? '')) cur.pos += 1;
  const endCh = cur.src[cur.pos];
  if (endCh === '!' || endCh === '?') cur.pos += 1;
  const lit = cur.src.slice(start, cur.pos).toUpperCase();
  return KNOWN_ERRORS.has(lit) ? { kind: 'err', value: lit } : null;
}

/** Consume an identifier, boolean literal, local A1 ref, or unquoted Sheet!Ref. */
export function readWordOrRef(cur: TokenCursor): Token | null {
  const word = readWord(cur);
  if (cur.src[cur.pos] === '!') return readSheetRefAfterBang(cur, word);
  const upper = word.toUpperCase();
  if (upper === 'TRUE' || upper === 'FALSE') return { kind: 'bool', value: upper };
  const isRef = cur.src[cur.pos] !== '(' && REF_SHAPE_RE.test(word);
  return { kind: isRef ? 'ref' : 'ident', value: upper };
}
