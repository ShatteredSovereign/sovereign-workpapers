/**
 * Live Construction WIP and Oil & Gas Sovereign functions (WIP, OG).
 */
import { computeDepletionSchedule, computeJibAndLos, computeProductionRun } from '../../oil-gas.ts';
import type { ClientOilGasWell } from '../../store.ts';
import { computeWipSchedule, type WipJobResult, type WipScheduleSummary } from '../../wip.ts';
import type { CellError, CellValue } from '../types.ts';
import type { EvalEnv, FormulaFn, SheetDataContext } from './eval-types.ts';
import { centsToFixed8 } from './fixed-point.ts';
import type { Ast } from './parser.ts';
import { evalStrArg } from './sovereign-tb.ts';

function errVal(code: CellError): CellValue { return { k: 'err', code }; }

const WIP_TOTAL_KEYS: ReadonlyMap<string, (s: WipScheduleSummary) => number> = new Map([
  ['total_revised_contract', (s) => s.totalRevisedContractCents],
  ['total_costs_incurred', (s) => s.totalCostsIncurredCents],
  ['total_earned_revenue', (s) => s.totalEarnedRevenueCents],
  ['total_billings', (s) => s.totalBillingsCents],
  ['total_underbillings', (s) => s.totalUnderbillingsCents],
  ['total_overbillings', (s) => s.totalOverbillingsCents],
  ['total_loss_provision', (s) => s.totalLossProvisionCents],
  ['total_current_year_revenue', (s) => s.totalCurrentYearRevenueCents],
  ['total_current_year_gross_profit', (s) => s.totalCurrentYearGrossProfitCents],
]);

const WIP_JOB_KEYS: ReadonlyMap<string, (j: WipJobResult) => bigint> = new Map([
  ['revised_contract', (j) => centsToFixed8(j.revisedContractCents)],
  ['percent_complete', (j) => BigInt(j.percentCompleteFixed8)],
  ['earned_revenue', (j) => centsToFixed8(j.earnedRevenueCents)],
  ['underbillings', (j) => centsToFixed8(j.underbillingsCents)],
  ['overbillings', (j) => centsToFixed8(j.overbillingsCents)],
  ['loss_provision', (j) => centsToFixed8(j.anticipatedLossProvisionCents)],
  ['costs_incurred', (j) => centsToFixed8(j.costsIncurredToDateCents)],
  ['billings', (j) => centsToFixed8(j.billingsToDateCents)],
]);

function getWipSummary(ctx: SheetDataContext): WipScheduleSummary | null {
  if (!ctx.wipCache.computed) {
    ctx.wipCache.computed = true;
    const jobs = ctx.clientBooks?.wipJobs;
    if (jobs !== undefined && jobs.length > 0) {
      ctx.wipCache.value = computeWipSchedule(ctx.clientBooks?.wipAsOfDate ?? '2026-12-31', jobs);
    }
  }
  return ctx.wipCache.value;
}

function resolveWipJobKey(summary: WipScheduleSummary, key: string, jobIdArg: Ast | undefined, env: EvalEnv): CellValue {
  const jobId = evalStrArg(jobIdArg, env);
  if (!jobId.ok) return errVal(jobId.err);
  const getter = WIP_JOB_KEYS.get(key);
  if (getter === undefined) return errVal('#NAME?');
  const job = summary.jobs.find((j) => j.jobId === jobId.text);
  return job === undefined ? errVal('#N/A') : { k: 'num', v: getter(job) };
}

function fnWip(args: readonly Ast[], env: EvalEnv): CellValue {
  if (args.length < 1 || args.length > 2) return errVal('#VALUE!');
  const key = evalStrArg(args[0], env);
  if (!key.ok) return errVal(key.err);
  const summary = getWipSummary(env.dataCtx);
  if (summary === null) return errVal('#NO_DATA!');
  if (args.length === 2) return resolveWipJobKey(summary, key.text, args[1], env);
  const getter = WIP_TOTAL_KEYS.get(key.text);
  return getter === undefined ? errVal('#NAME?') : { k: 'num', v: centsToFixed8(getter(summary)) };
}

function getOgProd(w: ClientOilGasWell, ctx: SheetDataContext) {
  if (!ctx.ogProdCache.has(w.wellId)) {
    ctx.ogProdCache.set(w.wellId, w.production ? computeProductionRun(w.deck, w.production) : null);
  }
  return ctx.ogProdCache.get(w.wellId) ?? null;
}

function getOgJib(w: ClientOilGasWell, ctx: SheetDataContext) {
  if (!ctx.ogJibCache.has(w.wellId)) {
    ctx.ogJibCache.set(w.wellId, w.jib ? computeJibAndLos(w.deck, w.jib) : null);
  }
  return ctx.ogJibCache.get(w.wellId) ?? null;
}

function getOgDepl(w: ClientOilGasWell, ctx: SheetDataContext) {
  if (!ctx.ogDeplCache.has(w.wellId)) {
    ctx.ogDeplCache.set(w.wellId, w.depletion ? computeDepletionSchedule(w.depletion) : null);
  }
  return ctx.ogDeplCache.get(w.wellId) ?? null;
}

const OG_KEYS: ReadonlyMap<string, (w: ClientOilGasWell, ctx: SheetDataContext) => number | null> = new Map([
  ['total_gross_revenue', (w, c) => getOgProd(w, c)?.totalGrossRevenueCents ?? null],
  ['total_severance_tax', (w, c) => getOgProd(w, c)?.totalSeveranceTaxCents ?? null],
  ['total_net_revenue', (w, c) => getOgProd(w, c)?.totalNetRevenueCents ?? null],
  ['total_loe', (w, c) => getOgJib(w, c)?.totalLoeCents ?? null],
  ['total_copas', (w, c) => getOgJib(w, c)?.totalCopasCents ?? null],
  ['total_jib', (w, c) => getOgJib(w, c)?.totalJibCents ?? null],
  ['cost_depletion', (w, c) => getOgDepl(w, c)?.costDepletionCents ?? null],
  ['allowable_percentage_depletion', (w, c) => getOgDepl(w, c)?.allowablePercentageDepletionCents ?? null],
  ['allowable_depletion', (w, c) => getOgDepl(w, c)?.allowableDepletionCents ?? null],
  ['idc_current_deduction', (w, c) => getOgDepl(w, c)?.idcCurrentDeductionCents ?? null],
]);

function resolveOgValue(key: string, wellId: string, ctx: SheetDataContext): CellValue {
  const wells = ctx.clientBooks?.oilGas;
  if (wells === undefined || wells.length === 0) return errVal('#NO_DATA!');
  const getter = OG_KEYS.get(key);
  if (getter === undefined) return errVal('#NAME?');
  const well = wells.find((w) => w.wellId === wellId);
  if (well === undefined) return errVal('#N/A');
  const cents = getter(well, ctx);
  return cents === null ? errVal('#NO_DATA!') : { k: 'num', v: centsToFixed8(cents) };
}

function fnOg(args: readonly Ast[], env: EvalEnv): CellValue {
  if (args.length !== 2) return errVal('#VALUE!');
  const key = evalStrArg(args[0], env);
  if (!key.ok) return errVal(key.err);
  const wellId = evalStrArg(args[1], env);
  if (!wellId.ok) return errVal(wellId.err);
  return resolveOgValue(key.text, wellId.text, env.dataCtx);
}

/** WIP and Oil & Gas live Sovereign functions. */
export const ENGINE_FUNCTIONS: ReadonlyMap<string, FormulaFn> = new Map([
  ['WIP', fnWip],
  ['OG', fnOg],
]);
