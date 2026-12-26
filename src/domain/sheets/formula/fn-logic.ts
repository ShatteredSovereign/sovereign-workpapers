/**
 * Logical & error-handling v1 spreadsheet functions (IF, AND, OR, IFERROR).
 */
import type { CellError, CellValue } from '../types.ts';
import type { EvalEnv, FormulaFn } from './eval-types.ts';
import type { Ast } from './parser.ts';

function errVal(code: CellError): CellValue { return { k: 'err', code }; }

function toBool(v: CellValue): boolean | CellError {
  if (v.k === 'err') return v.code;
  if (v.k === 'bool') return v.v;
  if (v.k === 'num') return v.v !== 0n;
  return v.k === 'blank' ? false : '#VALUE!';
}

function fnIf(args: readonly Ast[], env: EvalEnv): CellValue {
  const [a0, a1, a2] = args;
  if (a0 === undefined || a1 === undefined || args.length > 3) return errVal('#VALUE!');
  const cond = toBool(env.evalAst(a0));
  if (typeof cond === 'string') return errVal(cond);
  if (cond) return env.evalAst(a1);
  return a2 !== undefined ? env.evalAst(a2) : { k: 'bool', v: false };
}

function fnLogical(args: readonly Ast[], env: EvalEnv, mode: 'and' | 'or'): CellValue {
  if (args.length === 0) return errVal('#VALUE!');
  let result = mode === 'and';
  for (const arg of args) {
    const b = toBool(env.evalAst(arg));
    if (typeof b === 'string') return errVal(b);
    result = mode === 'and' ? result && b : result || b;
  }
  return { k: 'bool', v: result };
}

function fnIfError(args: readonly Ast[], env: EvalEnv): CellValue {
  const [a0, a1] = args;
  if (args.length !== 2 || a0 === undefined || a1 === undefined) return errVal('#VALUE!');
  const primary = env.evalAst(a0);
  if (primary.k !== 'err') return primary;
  if (primary.code === '#CYCLE!' || primary.code === '#LIMIT!') return primary;
  return env.evalAst(a1);
}

/** Built-in logical and error-handling functions. */
export const LOGIC_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ['IF', fnIf],
  ['AND', (a, e) => fnLogical(a, e, 'and')],
  ['OR', (a, e) => fnLogical(a, e, 'or')],
  ['IFERROR', fnIfError],
]);
