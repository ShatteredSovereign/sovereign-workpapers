/**
 * Live Trial Balance & Tick-and-Tie Sovereign functions (TB, TB_NAME, TIE).
 * Strictly scoped to per-client ClientBooks with ZERO workspace fallback (Decision D1).
 */
import type { ClientBooks } from '../../store.ts';
import type { CellError, CellValue } from '../types.ts';
import type { EvalEnv, FormulaFn, SheetDataContext } from './eval-types.ts';
import { centsToFixed8, fixed8ToCents } from './fixed-point.ts';
import { coerceToNumber } from './fn-math.ts';
import type { Ast } from './parser.ts';

/** Result of evaluating a string formula argument. */
export type StrArgResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly err: CellError };

function errVal(code: CellError): CellValue { return { k: 'err', code }; }

/** Evaluate a formula argument expecting a string literal or string-valued expression. */
export function evalStrArg(arg: Ast | undefined, env: EvalEnv): StrArgResult {
  if (arg === undefined) return { ok: false, err: '#VALUE!' };
  const v = env.evalAst(arg);
  if (v.k === 'err') return { ok: false, err: v.code };
  return v.k === 'str' ? { ok: true, text: v.v } : { ok: false, err: '#VALUE!' };
}

/** Build a per-client SheetDataContext from ClientBooks (never falls back to workspace TB). */
export function buildSheetDataContext(clientBooks: ClientBooks | undefined): SheetDataContext {
  let tbMap: Map<string, { readonly accountName: string; readonly balanceCents: number }> | null = null;
  if (clientBooks?.trialBalance !== undefined) {
    tbMap = new Map();
    for (const acc of clientBooks.trialBalance) {
      tbMap.set(acc.accountCode, { accountName: acc.accountName, balanceCents: acc.balanceCents });
    }
  }
  return {
    clientBooks,
    tbMap,
    wipCache: { computed: false, value: null },
    ogProdCache: new Map(),
    ogJibCache: new Map(),
    ogDeplCache: new Map(),
  };
}

function lookupTb(args: readonly Ast[], env: EvalEnv): { accountName: string; balanceCents: number } | CellError {
  if (args.length !== 1) return '#VALUE!';
  const code = evalStrArg(args[0], env);
  if (!code.ok) return code.err;
  if (env.dataCtx.tbMap === null) return '#NO_TB!';
  return env.dataCtx.tbMap.get(code.text) ?? '#N/A';
}

function fnTb(args: readonly Ast[], env: EvalEnv): CellValue {
  const acc = lookupTb(args, env);
  return typeof acc === 'string' ? errVal(acc) : { k: 'num', v: centsToFixed8(acc.balanceCents) };
}

function fnTbName(args: readonly Ast[], env: EvalEnv): CellValue {
  const acc = lookupTb(args, env);
  return typeof acc === 'string' ? errVal(acc) : { k: 'str', v: acc.accountName };
}

function computeTieBadge(acc: { readonly balanceCents: number } | undefined, amountCents: number): 'TIED' | 'VARIANCE' | 'MISSING_TB_ACCOUNT' {
  if (acc === undefined) return 'MISSING_TB_ACCOUNT';
  return amountCents === acc.balanceCents ? 'TIED' : 'VARIANCE';
}

function fnTie(args: readonly Ast[], env: EvalEnv): CellValue {
  const [a0, a1] = args;
  if (args.length !== 2 || a0 === undefined) return errVal('#VALUE!');
  const amt = coerceToNumber(env.evalAst(a0));
  if (typeof amt === 'string') return errVal(amt);
  const code = evalStrArg(a1, env);
  if (!code.ok) return errVal(code.err);
  if (env.dataCtx.tbMap === null) return errVal('#NO_TB!');
  const amountCents = fixed8ToCents(amt);
  const badge = computeTieBadge(env.dataCtx.tbMap.get(code.text), amountCents);
  env.recordTie({
    wpRef: env.currentWpRef,
    sheetTitle: env.currentSheetTitle,
    cell: env.currentCell,
    accountCode: code.text,
    amountCents,
    badge,
    category: 'GENERAL',
  });
  return { k: 'str', v: badge };
}

/** Trial Balance and Tick-and-Tie Sovereign functions. */
export const TB_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ['TB', fnTb],
  ['TB_NAME', fnTbName],
  ['TIE', fnTie],
]);
