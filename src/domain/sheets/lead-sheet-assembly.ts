/**
 * Assemble Spec E lead sheets and financial statements from a Trial Balance.
 * Fail closed with UNMAPPED_ACCOUNTS when any non-zero account cannot be mapped.
 */
import { assertCents, fail, sumCents } from '../../core/index.ts';
import {
  assertMappedNonZeroAccounts,
  assertTrialBalanceBalanced,
  assertUniqueTrialBalanceAccounts,
  type TrialBalanceLike,
} from '../trial-balance.ts';
import {
  listLeadSheetSections,
  mapAccountToLeadSheet,
  normalizeLeadSheetMappings,
  type LeadSheetMappingInput,
  type LeadSheetSection,
} from './lead-sheets.ts';

/** One TB account placed on a lead sheet. */
export interface LeadSheetAccountLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly balanceCents: number;
}

/** One assembled Spec E lead-sheet section. */
export interface AssembledLeadSheet {
  readonly section: LeadSheetSection;
  readonly accounts: readonly LeadSheetAccountLine[];
  readonly totalCents: number;
}

/** Assembled lead-sheet binder. */
export interface LeadSheetBinder {
  readonly sections: readonly AssembledLeadSheet[];
}

/** Integer-cent financial statements derived from mapped lead sheets. */
export interface FinancialStatements {
  readonly assetsCents: number;
  readonly liabilitiesCents: number;
  readonly equityCents: number;
  readonly revenueCents: number;
  readonly expenseCents: number;
  readonly otherIncomeExpenseCents: number;
  readonly netIncomeCents: number;
  readonly binder: LeadSheetBinder;
}

const ASSET_ALPHAS: ReadonlySet<string> = new Set(['A', 'B', 'C', 'D', 'E']);
const LIABILITY_ALPHAS: ReadonlySet<string> = new Set(['AA', 'BB', 'CC']);
const EQUITY_ALPHAS: ReadonlySet<string> = new Set(['EE']);
const REVENUE_ALPHAS: ReadonlySet<string> = new Set(['10']);
const EXPENSE_ALPHAS: ReadonlySet<string> = new Set(['20', '30']);
const OTHER_ALPHAS: ReadonlySet<string> = new Set(['40']);

function mappedCodesFor(
  accounts: readonly TrialBalanceLike[],
  explicitMappings?: Readonly<Record<string, string>>,
): Set<string> {
  const mapped = new Set<string>();
  for (const acc of accounts) {
    if (mapAccountToLeadSheet(acc.accountCode, explicitMappings) !== undefined) mapped.add(acc.accountCode);
  }
  return mapped;
}

function lineFromAccount(acc: TrialBalanceLike): LeadSheetAccountLine {
  return {
    accountCode: acc.accountCode,
    accountName: acc.accountName,
    balanceCents: assertCents(acc.balanceCents, 'balanceCents'),
  };
}

function assembleSection(
  section: LeadSheetSection,
  accounts: readonly TrialBalanceLike[],
  explicitMappings?: Readonly<Record<string, string>>,
): AssembledLeadSheet {
  const lines = accounts
    .filter((acc) => mapAccountToLeadSheet(acc.accountCode, explicitMappings)?.alpha === section.alpha)
    .map(lineFromAccount);
  return { section, accounts: lines, totalCents: sumCents(lines.map((l) => l.balanceCents)) };
}

function assertAssemblyReady(
  accounts: readonly TrialBalanceLike[],
  explicitMappings?: Readonly<Record<string, string>>,
): void {
  if (!Array.isArray(accounts)) fail('INVALID_INPUT', 'Trial Balance must be an array');
  assertUniqueTrialBalanceAccounts(accounts);
  assertTrialBalanceBalanced(accounts);
  assertMappedNonZeroAccounts(accounts, mappedCodesFor(accounts, explicitMappings));
}

/** Assemble the 13-section lead-sheet binder; fail closed on unmapped non-zero accounts. */
export function assembleLeadSheets(
  accounts: readonly TrialBalanceLike[],
  explicitMappings?: LeadSheetMappingInput,
): LeadSheetBinder {
  const mappings = normalizeLeadSheetMappings(explicitMappings);
  assertAssemblyReady(accounts, mappings);
  return { sections: listLeadSheetSections().map((section) => assembleSection(section, accounts, mappings)) };
}

function sectionTotal(binder: LeadSheetBinder, alphas: ReadonlySet<string>): number {
  return sumCents(binder.sections.filter((s) => alphas.has(s.section.alpha)).map((s) => s.totalCents));
}

function signedCreditTotal(cents: number): number {
  return cents === 0 ? 0 : -cents;
}

/** Assemble balance-sheet and income-statement totals from mapped lead sheets. */
export function assembleFinancialStatements(
  accounts: readonly TrialBalanceLike[],
  explicitMappings?: LeadSheetMappingInput,
): FinancialStatements {
  const binder = assembleLeadSheets(accounts, explicitMappings);
  const assetsCents = sectionTotal(binder, ASSET_ALPHAS);
  const liabilitiesCents = signedCreditTotal(sectionTotal(binder, LIABILITY_ALPHAS));
  const equityCents = signedCreditTotal(sectionTotal(binder, EQUITY_ALPHAS));
  const revenueCents = signedCreditTotal(sectionTotal(binder, REVENUE_ALPHAS));
  const expenseCents = sectionTotal(binder, EXPENSE_ALPHAS);
  const otherIncomeExpenseCents = sectionTotal(binder, OTHER_ALPHAS);
  const netIncomeCents = revenueCents - expenseCents - otherIncomeExpenseCents;
  return {
    assetsCents, liabilitiesCents, equityCents, revenueCents, expenseCents,
    otherIncomeExpenseCents, netIncomeCents, binder,
  };
}
