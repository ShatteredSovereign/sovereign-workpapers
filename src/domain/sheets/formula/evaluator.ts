/**
 * Deterministic AST evaluator for Custom Workpaper Sheets (zero eval / new Function).
 */
import type { CellError, CellValue } from '../types.ts';
import type { EvalEnv } from './eval-types.ts';
import {
  checkMagnitude,
  divBigIntHalfAway,
  divFixed8,
  fixed8ToDecimalString,
  mulFixed8,
  parseDecimalToFixed8,
  powFixed8,
} from './fixed-point.ts';
import type { FormulaFn } from './eval-types.ts';
import { coerceToNumber } from './fn-coerce.ts';
import { COND_FUNCTIONS } from './fn-cond.ts';
import { LOGIC_FUNCTIONS } from './fn-logic.ts';
import { MATH_FUNCTIONS } from './fn-math.ts';
import type { Ast, BinOp } from './parser.ts';
import { ENGINE_FUNCTIONS } from './sovereign-engines.ts';
import { TB_FUNCTIONS } from './sovereign-tb.ts';

/** ReadonlyMap of all v1 built-in spreadsheet functions (FM-026). */
export const BUILTIN_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ...MATH_FUNCTIONS,
  ...LOGIC_FUNCTIONS,
  ...COND_FUNCTIONS,
]);

/** ReadonlyMap of live Sovereign functions (FM-026). */
export const SOVEREIGN_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ...TB_FUNCTIONS,
  ...ENGINE_FUNCTIONS,
]);

function errVal(code: CellError): CellValue { return { k: 'err', code }; }
function numVal(v: bigint | null): CellValue {
  if (v === null) return errVal('#NUM!');
  const checked = checkMagnitude(v);
  return checked === null ? errVal('#NUM!') : { k: 'num', v: checked };
}

function valueToConcatText(v: CellValue): string {
  if (v.k === 'str') return v.v;
  if (v.k === 'num') return fixed8ToDecimalString(v.v);
  if (v.k === 'bool') return v.v ? 'TRUE' : 'FALSE';
  return '';
}

function evalUnary(op: '-' | '+' | '%', x: CellValue): CellValue {
  const n = coerceToNumber(x);
  if (typeof n === 'string') return errVal(n);
  if (op === '-') return numVal(-n);
  return op === '%' ? numVal(divBigIntHalfAway(n, 100n)) : numVal(n);
}

const ARITH_OPS: ReadonlyMap<string, (a: bigint, b: bigint) => CellValue> = new Map([
  ['+', (a, b) => numVal(a + b)],
  ['-', (a, b) => numVal(a - b)],
  ['*', (a, b) => numVal(mulFixed8(a, b))],
  ['/', (a, b) => (b === 0n ? errVal('#DIV/0!') : numVal(divFixed8(a, b)))],
  ['^', (a, b) => numVal(powFixed8(a, b))],
]);

const CMP_OPS: ReadonlyMap<string, (cmp: number) => boolean> = new Map([
  ['=', (c) => c === 0],
  ['<>', (c) => c !== 0],
  ['<', (c) => c < 0],
  ['<=', (c) => c <= 0],
  ['>', (c) => c > 0],
  ['>=', (c) => c >= 0],
]);

function compareBigInt(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareValues(l: CellValue, r: CellValue): number {
  if (l.k === 'num' && r.k === 'num') return compareBigInt(l.v, r.v);
  if (l.k === 'bool' && r.k === 'bool') return Number(l.v) - Number(r.v);
  const ls = valueToConcatText(l).toLowerCase();
  const rs = valueToConcatText(r).toLowerCase();
  return ls < rs ? -1 : ls > rs ? 1 : 0;
}

function evalArithPair(arith: (a: bigint, b: bigint) => CellValue, l: CellValue, r: CellValue): CellValue {
  const a = coerceToNumber(l);
  if (typeof a === 'string') return errVal(a);
  const b = coerceToNumber(r);
  return typeof b === 'string' ? errVal(b) : arith(a, b);
}

function evalBinary(op: BinOp, l: CellValue, r: CellValue): CellValue {
  if (l.k === 'err') return l;
  if (r.k === 'err') return r;
  if (op === '&') return { k: 'str', v: valueToConcatText(l) + valueToConcatText(r) };
  const arith = ARITH_OPS.get(op);
  if (arith !== undefined) return evalArithPair(arith, l, r);
  const cmpFn = CMP_OPS.get(op);
  return cmpFn !== undefined ? { k: 'bool', v: cmpFn(compareValues(l, r)) } : errVal('#VALUE!');
}

function evalLeaf(ast: Ast): CellValue | null {
  if (ast.t === 'err') return errVal(ast.code);
  if (ast.t === 'num') return numVal(parseDecimalToFixed8(ast.v));
  if (ast.t === 'str') return { k: 'str', v: ast.v };
  if (ast.t === 'bool') return { k: 'bool', v: ast.v };
  return ast.t === 'range' ? errVal('#VALUE!') : null;
}

function evalCall(ast: Extract<Ast, { t: 'call' }>, env: EvalEnv): CellValue {
  const fn = BUILTIN_FUNCTIONS.get(ast.name) ?? SOVEREIGN_FUNCTIONS.get(ast.name);
  return fn === undefined ? errVal('#NAME?') : fn(ast.args, env);
}

/** Evaluate a single AST node against env. */
export function evaluateAst(ast: Ast, env: EvalEnv): CellValue {
  const leaf = evalLeaf(ast);
  if (leaf !== null) return leaf;
  if (ast.t === 'ref') return env.resolveRef(ast.ref.sheet, ast.ref.row, ast.ref.col);
  if (ast.t === 'unary') return evalUnary(ast.op, env.evalAst(ast.x));
  if (ast.t === 'bin') return evalBinary(ast.op, env.evalAst(ast.l), env.evalAst(ast.r));
  return ast.t === 'call' ? evalCall(ast, env) : errVal('#VALUE!');
}

