/**
 * Criteria-based aggregate functions (COUNTIF, SUMIF).
 */
import type { CellError, CellValue } from '../types.ts';
import { matchesCriterion } from './criteria.ts';
import type { EvalEnv, FormulaFn } from './eval-types.ts';
import { FP_SCALE, checkMagnitude } from './fixed-point.ts';
import type { Ast } from './parser.ts';

function errVal(code: CellError): CellValue { return { k: 'err', code }; }
function numVal(v: bigint): CellValue {
  const checked = checkMagnitude(v);
  return checked === null ? errVal('#NUM!') : { k: 'num', v: checked };
}

function resolveCritAndRange(
  args: readonly Ast[],
  env: EvalEnv,
): { cells: readonly CellValue[]; crit: CellValue } | CellError {
  const [a0, a1] = args;
  if (a0?.t !== 'range' || a1 === undefined) return '#VALUE!';
  const cells = env.expandRange(a0);
  if (typeof cells === 'string') return cells;
  const crit = env.evalAst(a1);
  return crit.k === 'err' ? crit.code : { cells, crit };
}

function fnCountIf(args: readonly Ast[], env: EvalEnv): CellValue {
  if (args.length !== 2) return errVal('#VALUE!');
  const resolved = resolveCritAndRange(args, env);
  if (typeof resolved === 'string') return errVal(resolved);
  let count = 0n;
  for (const c of resolved.cells) {
    if (matchesCriterion(c, resolved.crit)) count += 1n;
  }
  return numVal(count * FP_SCALE);
}

function sumMatchingCells(
  critCells: readonly CellValue[],
  sumCells: readonly CellValue[],
  crit: CellValue,
): bigint {
  let total = 0n;
  const len = Math.min(critCells.length, sumCells.length);
  for (let i = 0; i < len; i++) {
    const cc = critCells[i];
    const sc = sumCells[i];
    if (cc !== undefined && sc?.k === 'num' && matchesCriterion(cc, crit)) total += sc.v;
  }
  return total;
}

function fnSumIf(args: readonly Ast[], env: EvalEnv): CellValue {
  if (args.length !== 2 && args.length !== 3) return errVal('#VALUE!');
  const resolved = resolveCritAndRange(args, env);
  if (typeof resolved === 'string') return errVal(resolved);
  const sumArg = args[2] ?? args[0];
  if (sumArg?.t !== 'range') return errVal('#VALUE!');
  const sumCells = env.expandRange(sumArg);
  if (typeof sumCells === 'string') return errVal(sumCells);
  return numVal(sumMatchingCells(resolved.cells, sumCells, resolved.crit));
}

/** Conditional aggregate functions (COUNTIF, SUMIF). */
export const COND_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ['COUNTIF', fnCountIf],
  ['SUMIF', fnSumIf],
]);
