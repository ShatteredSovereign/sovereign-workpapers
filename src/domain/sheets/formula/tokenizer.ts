/**
 * Linear O(n) single-pass formula tokenizer (zero ReDoS, FM-013).
 */
import { stripBidiAndControl } from '../../../core/index.ts';
import { SHEET_LIMITS } from '../limits.ts';
import type { CellError } from '../types.ts';
import {
  isAsciiDigit,
  isWordChar,
  readDelimited,
  readErrorLiteral,
  readNumberToken,
  readSheetRefAfterBang,
  readWordOrRef,
  type Token,
  type TokenCursor,
  type TokenKind,
} from './tokenizer-readers.ts';

export type { Token, TokenKind };

/** TokenizeResult contract definition. */
export type TokenizeResult =
  | { readonly ok: true; readonly tokens: readonly Token[] }
  | { readonly ok: false; readonly error: CellError };

const TWO_CHAR_OPS: ReadonlySet<string> = new Set(['<>', '<=', '>=']);
const CHAR_KINDS: ReadonlyMap<string, TokenKind> = new Map([
  ['+', 'op'], ['-', 'op'], ['*', 'op'], ['/', 'op'], ['^', 'op'], ['%', 'op'],
  ['&', 'op'], ['=', 'op'], ['<', 'op'], ['>', 'op'],
  ['(', 'lparen'], [')', 'rparen'], [',', 'comma'], [':', 'colon'],
]);

function readPunctOrOp(cur: TokenCursor): Token | null {
  const two = cur.src.slice(cur.pos, cur.pos + 2);
  if (TWO_CHAR_OPS.has(two)) { cur.pos += 2; return { kind: 'op', value: two }; }
  const ch = cur.src[cur.pos] ?? '';
  const kind = CHAR_KINDS.get(ch);
  if (kind === undefined) return null;
  cur.pos += 1;
  return { kind, value: ch };
}

function readQuotedToken(cur: TokenCursor, quote: string): Token | null {
  const s = readDelimited(cur, quote);
  if (s === null) return null;
  return quote === '"' ? { kind: 'str', value: s } : readSheetRefAfterBang(cur, s);
}

function readNextToken(cur: TokenCursor): Token | null {
  const ch = cur.src[cur.pos] ?? '';
  if (ch === '"' || ch === "'") return readQuotedToken(cur, ch);
  if (ch === '#') return readErrorLiteral(cur);
  if (isAsciiDigit(ch)) return readNumberToken(cur);
  return isWordChar(ch) ? readWordOrRef(cur) : readPunctOrOp(cur);
}

function skipSpaces(cur: TokenCursor): void {
  while (cur.pos < cur.src.length && (cur.src[cur.pos] ?? '').trim() === '') cur.pos += 1;
}

function scanAllTokens(cur: TokenCursor): TokenizeResult {
  const tokens: Token[] = [];
  skipSpaces(cur);
  while (cur.pos < cur.src.length) {
    if (tokens.length >= SHEET_LIMITS.MAX_TOKENS) return { ok: false, error: '#LIMIT!' };
    const tok = readNextToken(cur);
    if (tok === null) return { ok: false, error: '#NAME?' };
    tokens.push(tok);
    skipSpaces(cur);
  }
  return { ok: true, tokens };
}

/** Tokenize a formula string starting with '=' in O(n) time with strict length and token caps. */
export function tokenizeFormula(raw: string): TokenizeResult {
  const cleaned = stripBidiAndControl(raw).trim();
  if (cleaned.length > SHEET_LIMITS.MAX_FORMULA_LEN) return { ok: false, error: '#LIMIT!' };
  const body = cleaned.startsWith('=') ? cleaned.slice(1) : cleaned;
  return scanAllTokens({ src: body, pos: 0 });
}
