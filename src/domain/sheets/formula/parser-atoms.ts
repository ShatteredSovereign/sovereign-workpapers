/**
 * Primary expression, range, and function-call parsing helpers for the formula parser.
 */
import { SHEET_LIMITS } from '../limits.ts';
import type { CellError } from '../types.ts';
import { parseLocalCellRef, type ParsedRef } from './refs.ts';
import type { Token } from './tokenizer.ts';

/** Supported binary formula operators. */
export type BinOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=';

/** Discriminated AST union produced by parseFormula. */
export type Ast =
  | { readonly t: 'num'; readonly v: string }
  | { readonly t: 'str'; readonly v: string }
  | { readonly t: 'bool'; readonly v: boolean }
  | { readonly t: 'ref'; readonly ref: ParsedRef }
  | { readonly t: 'range'; readonly sheet?: string; readonly a: ParsedRef; readonly b: ParsedRef }
  | { readonly t: 'unary'; readonly op: '-' | '+' | '%'; readonly x: Ast }
  | { readonly t: 'bin'; readonly op: BinOp; readonly l: Ast; readonly r: Ast }
  | { readonly t: 'call'; readonly name: string; readonly args: readonly Ast[] }
  | { readonly t: 'err'; readonly code: CellError };

/** Mutable cursor and recursion-depth guard for formula parsing. */
export interface ParserState {
  readonly tokens: readonly Token[];
  pos: number;
  depth: number;
  limitHit: boolean;
}

/** Return the current lookahead token without advancing. */
export function peekToken(st: ParserState): Token | undefined { return st.tokens[st.pos]; }
/** Construct an error AST node. */
export function errAst(code: CellError): Ast { return { t: 'err', code }; }

function parseRangeEnd(st: ParserState, start: ParsedRef, startSheet: string | undefined): Ast {
  const endTok = peekToken(st);
  if (endTok?.kind !== 'ref') return errAst('#REF!');
  st.pos += 1;
  const sheet = startSheet ?? endTok.sheet;
  const end = parseLocalCellRef(endTok.value, sheet);
  if (end === null) return errAst('#REF!');
  return { t: 'range', ...(sheet !== undefined ? { sheet } : {}), a: start, b: end };
}

function parseRefOrRange(st: ParserState, tok: Token): Ast {
  const start = parseLocalCellRef(tok.value, tok.sheet);
  if (start === null) return errAst('#REF!');
  if (peekToken(st)?.kind !== 'colon') return { t: 'ref', ref: start };
  st.pos += 1;
  return parseRangeEnd(st, start, tok.sheet);
}

function parseArgList(st: ParserState, parseExpr: (s: ParserState) => Ast): Ast[] | null {
  const args: Ast[] = [];
  if (peekToken(st)?.kind === 'rparen') return args;
  let more = true;
  while (more) {
    if (args.length >= SHEET_LIMITS.MAX_FN_ARGS) { st.limitHit = true; return null; }
    args.push(parseExpr(st));
    more = peekToken(st)?.kind === 'comma';
    if (more) st.pos += 1;
  }
  return args;
}

function parseCall(st: ParserState, name: string, parseExpr: (s: ParserState) => Ast): Ast {
  if (st.depth >= SHEET_LIMITS.MAX_PARSER_DEPTH) { st.limitHit = true; return errAst('#LIMIT!'); }
  st.pos += 1;
  st.depth += 1;
  const args = parseArgList(st, parseExpr);
  st.depth -= 1;
  if (args === null) return errAst('#LIMIT!');
  if (peekToken(st)?.kind !== 'rparen') return errAst('#VALUE!');
  st.pos += 1;
  return { t: 'call', name, args };
}

function parseParen(st: ParserState, parseExpr: (s: ParserState) => Ast): Ast {
  if (st.depth >= SHEET_LIMITS.MAX_PARSER_DEPTH) { st.limitHit = true; return errAst('#LIMIT!'); }
  st.depth += 1;
  const inner = parseExpr(st);
  st.depth -= 1;
  if (peekToken(st)?.kind !== 'rparen') return errAst('#VALUE!');
  st.pos += 1;
  return inner;
}

function parseLiteral(tok: Token): Ast | null {
  if (tok.kind === 'num') return { t: 'num', v: tok.value };
  if (tok.kind === 'str') return { t: 'str', v: tok.value };
  if (tok.kind === 'bool') return { t: 'bool', v: tok.value === 'TRUE' };
  if (tok.kind === 'err') return errAst(tok.value as CellError);
  return null;
}

/** Parse a primary expression (literal, ref/range, function call, or parenthesized subexpression). */
export function parsePrimaryAtom(st: ParserState, parseExpr: (s: ParserState) => Ast): Ast {
  const tok = peekToken(st);
  if (tok === undefined) return errAst('#VALUE!');
  st.pos += 1;
  const lit = parseLiteral(tok);
  if (lit !== null) return lit;
  if (tok.kind === 'ref') return parseRefOrRange(st, tok);
  if (tok.kind === 'ident' && peekToken(st)?.kind === 'lparen') return parseCall(st, tok.value, parseExpr);
  if (tok.kind === 'lparen') return parseParen(st, parseExpr);
  return errAst('#NAME?');
}
