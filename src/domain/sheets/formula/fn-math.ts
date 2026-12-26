/**
 * Numeric & aggregate v1 spreadsheet functions (SUM, AVERAGE, MIN, MAX, COUNT, ROUND, ABS).
 */
import type { CellError, CellValue } from '../types.ts';
import type { EvalEnv, FormulaFn } from './eval-types.ts';
import { FP_SCALE, checkMagnitude, divBigIntHalfAway, roundFixed8 } from './fixed-point.ts';
import { coerceToNumber, collectRangeNumbers } from './fn-coerce.ts';
import type { Ast } from './parser.ts';

export { coerceToNumber };

function errVal(code: CellError): CellValue { return { k: 'err', code }; }
function numVal(v: bigint): CellValue {
  const checked = checkMagnitude(v);
  return checked === null ? errVal('#NUM!') : { k: 'num', v: checked };
}

function sumBigInts(nums: readonly bigint[]): bigint {
  let total = 0n;
  for (const n of nums) total += n;
  return total;
}

function fnSum(args: readonly Ast[], env: EvalEnv): CellValue {
  const nums = collectRangeNumbers(args, env);
  return typeof nums === 'string' ? errVal(nums) : numVal(sumBigInts(nums));
}

function fnAverage(args: readonly Ast[], env: EvalEnv): CellValue {
  const nums = collectRangeNumbers(args, env);
  if (typeof nums === 'string') return errVal(nums);
  if (nums.length === 0) return errVal('#DIV/0!');
  return numVal(divBigIntHalfAway(sumBigInts(nums), BigInt(nums.length)));
}

function pickBetter(best: bigint, cur: bigint, pickMax: boolean): bigint {
  return pickMax ? (cur > best ? cur : best) : (cur < best ? cur : best);
}

function fnExtremum(args: readonly Ast[], env: EvalEnv, pickMax: boolean): CellValue {
  const nums = collectRangeNumbers(args, env);
  if (typeof nums === 'string') return errVal(nums);
  if (nums.length === 0) return numVal(0n);
  let best = nums[0] ?? 0n;
  for (const cur of nums) best = pickBetter(best, cur, pickMax);
  return numVal(best);
}

function fnCount(args: readonly Ast[], env: EvalEnv): CellValue {
  const nums = collectRangeNumbers(args, env);
  return typeof nums === 'string' ? errVal(nums) : numVal(BigInt(nums.length) * FP_SCALE);
}

function fnAbs(args: readonly Ast[], env: EvalEnv): CellValue {
  const first = args[0];
  if (args.length !== 1 || first === undefined) return errVal('#VALUE!');
  const n = coerceToNumber(env.evalAst(first));
  return typeof n === 'string' ? errVal(n) : numVal(n < 0n ? -n : n);
}

function fnRound(args: readonly Ast[], env: EvalEnv): CellValue {
  const [a0, a1] = args;
  if (args.length !== 2 || a0 === undefined || a1 === undefined) return errVal('#VALUE!');
  const x = coerceToNumber(env.evalAst(a0));
  if (typeof x === 'string') return errVal(x);
  const d = coerceToNumber(env.evalAst(a1));
  if (typeof d === 'string') return errVal(d);
  const rounded = roundFixed8(x, Number(d / FP_SCALE));
  return rounded === null ? errVal('#NUM!') : numVal(rounded);
}

/** Built-in numeric and aggregate functions. */
export const MATH_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ['SUM', fnSum],
  ['AVERAGE', fnAverage],
  ['MIN', (a, e) => fnExtremum(a, e, false)],
  ['MAX', (a, e) => fnExtremum(a, e, true)],
  ['COUNT', fnCount],
  ['ROUND', fnRound],
  ['ABS', fnAbs],
]);
