/**
 * Scalar numeric coercion and range-number collection helpers for built-in functions.
 */
import type { CellError, CellValue } from '../types.ts';
import type { EvalEnv } from './eval-types.ts';
import { FP_SCALE, parseDecimalToFixed8 } from './fixed-point.ts';
import type { Ast } from './parser.ts';

/** Coerce a scalar CellValue to 1e8 BigInt (blank -> 0, bool -> 1/0, numeric text -> parsed). */
export function coerceToNumber(val: CellValue): bigint | CellError {
  if (val.k === 'err') return val.code;
  if (val.k === 'num') return val.v;
  if (val.k === 'blank') return 0n;
  if (val.k === 'bool') return val.v ? FP_SCALE : 0n;
  const parsed = parseDecimalToFixed8(val.v);
  return parsed === null ? '#VALUE!' : parsed;
}

function appendRangeNums(cells: readonly CellValue[], out: bigint[]): CellError | null {
  for (const c of cells) {
    if (c.k === 'err') return c.code;
    if (c.k === 'num') out.push(c.v);
  }
  return null;
}

function collectOneArg(arg: Ast, env: EvalEnv, out: bigint[]): CellError | null {
  if (arg.t === 'range') {
    const cells = env.expandRange(arg);
    return typeof cells === 'string' ? cells : appendRangeNums(cells, out);
  }
  const v = env.evalAst(arg);
  if (v.k === 'blank') return null;
  const n = coerceToNumber(v);
  if (typeof n === 'string') return n;
  out.push(n);
  return null;
}

/** Expand range and scalar arguments into a flat list of 1e8 fixed-point numbers. */
export function collectRangeNumbers(args: readonly Ast[], env: EvalEnv): bigint[] | CellError {
  const out: bigint[] = [];
  for (const arg of args) {
    const err = collectOneArg(arg, env, out);
    if (err !== null) return err;
  }
  return out;
}
