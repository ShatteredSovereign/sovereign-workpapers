/**
 * Bounded recursive-descent formula parser with iterative binary chains (depth <= 64, FM-028).
 */
import { SHEET_LIMITS } from '../limits.ts';
import {
  errAst,
  parsePrimaryAtom,
  peekToken,
  type Ast,
  type BinOp,
  type ParserState,
} from './parser-atoms.ts';
import { tokenizeFormula } from './tokenizer.ts';

export type { Ast, BinOp };

const CMP_OPS: ReadonlySet<string> = new Set(['=', '<>', '<', '>', '<=', '>=']);
const CONCAT_OPS: ReadonlySet<string> = new Set(['&']);
const ADD_OPS: ReadonlySet<string> = new Set(['+', '-']);
const MUL_OPS: ReadonlySet<string> = new Set(['*', '/']);

function parseBinChain(st: ParserState, ops: ReadonlySet<string>, next: (s: ParserState) => Ast): Ast {
  let left = next(st);
  let tok = peekToken(st);
  while (tok !== undefined && tok.kind === 'op' && ops.has(tok.value)) {
    st.pos += 1;
    left = { t: 'bin', op: tok.value as BinOp, l: left, r: next(st) };
    tok = peekToken(st);
  }
  return left;
}

function parseComparison(st: ParserState): Ast { return parseBinChain(st, CMP_OPS, parseConcat); }
function parseConcat(st: ParserState): Ast { return parseBinChain(st, CONCAT_OPS, parseAdditive); }
function parseAdditive(st: ParserState): Ast { return parseBinChain(st, ADD_OPS, parseMultiplicative); }
function parseMultiplicative(st: ParserState): Ast { return parseBinChain(st, MUL_OPS, parsePower); }

function parsePower(st: ParserState): Ast {
  const left = parseUnary(st);
  if (peekToken(st)?.kind === 'op' && peekToken(st)?.value === '^') {
    st.pos += 1;
    return { t: 'bin', op: '^', l: left, r: parseUnary(st) };
  }
  return left;
}

function parseUnary(st: ParserState): Ast {
  const tok = peekToken(st);
  if (tok?.kind === 'op' && (tok.value === '-' || tok.value === '+')) {
    if (st.depth >= SHEET_LIMITS.MAX_PARSER_DEPTH) { st.limitHit = true; return errAst('#LIMIT!'); }
    st.pos += 1;
    st.depth += 1;
    const x = parseUnary(st);
    st.depth -= 1;
    return { t: 'unary', op: tok.value, x };
  }
  return parsePostfix(st);
}

function parsePostfix(st: ParserState): Ast {
  let node = parsePrimaryAtom(st, parseComparison);
  while (peekToken(st)?.kind === 'op' && peekToken(st)?.value === '%') {
    st.pos += 1;
    node = { t: 'unary', op: '%', x: node };
  }
  return node;
}

/** Parse a formula string into a bounded AST (never throws on malformed formula text). */
export function parseFormula(raw: string): Ast {
  const tokRes = tokenizeFormula(raw);
  if (!tokRes.ok) return errAst(tokRes.error);
  if (tokRes.tokens.length === 0) return errAst('#VALUE!');
  const st: ParserState = { tokens: tokRes.tokens, pos: 0, depth: 0, limitHit: false };
  const ast = parseComparison(st);
  if (st.limitHit) return errAst('#LIMIT!');
  if (st.pos !== st.tokens.length) return errAst('#VALUE!');
  return ast;
}
