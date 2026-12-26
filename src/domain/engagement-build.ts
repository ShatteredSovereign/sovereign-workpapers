/**
 * Engagement TB normalization and year-end roll-forward builders.
 */
import { assertIsoDate, assertNonEmptyText, fail } from '../core/index.ts';
import {
  closeProfitAndLossIntoRetainedEarnings,
  selectRolloverTrialBalance,
  type RolloverTbSources,
} from './engagement-close.ts';
import { normalizeLeadSheetMappings, type LeadSheetMappingInput } from './sheets/lead-sheets.ts';
import {
  assertTrialBalanceAccounts,
  assertTrialBalanceBalanced,
  assertUniqueAccountCodes,
} from './trial-balance.ts';
import type { TrialBalanceAccount } from './tick-types.ts';

interface EngagementAccount {
  readonly accountCode: string;
  readonly accountName: string;
  readonly leadSheetCode?: string;
}

interface EngagementClientMetadata {
  readonly displayName: string;
}

interface CreateEngagementInput {
  readonly year: number;
  readonly periodEnd: string;
  readonly clientMetadata: EngagementClientMetadata;
  readonly chartOfAccounts?: readonly EngagementAccount[];
  readonly leadSheetMappings?: LeadSheetMappingInput;
  readonly permanentFileRefs?: readonly string[];
  readonly trialBalance?: readonly TrialBalanceAccount[];
  readonly unadjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance?: readonly TrialBalanceAccount[];
}

interface Engagement {
  readonly schemaVersion: '1.0.0';
  readonly engagementId: string;
  readonly clientId: string;
  readonly year: number;
  readonly periodEnd: string;
  readonly locked: boolean;
  readonly clientMetadata: EngagementClientMetadata;
  readonly chartOfAccounts: readonly EngagementAccount[];
  readonly leadSheetMappings: Readonly<Record<string, string>>;
  readonly permanentFileRefs: readonly string[];
  readonly trialBalance: readonly TrialBalanceAccount[];
  readonly unadjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance: readonly TrialBalanceAccount[];
  readonly openingBalances: readonly TrialBalanceAccount[];
  readonly priorYearComparativeBalances: readonly TrialBalanceAccount[];
}

interface LoadedEngagement extends Omit<Engagement, 'unadjustedTrialBalance' | 'adjustedTrialBalance' | 'finalFsTrialBalance'> {
  readonly unadjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance?: readonly TrialBalanceAccount[];
}

const YEAR_MIN = 1900;
const YEAR_MAX = 9999;

/** Unadjusted, Adjusted, and Final FS trial balances stored on an engagement. */
interface EngagementTrialBalances {
  readonly trialBalance: readonly TrialBalanceAccount[];
  readonly unadjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance: readonly TrialBalanceAccount[];
}

/** Validate an engagement year integer. */
export function assertEngagementYear(year: number): number {
  if (!Number.isSafeInteger(year) || year < YEAR_MIN || year > YEAR_MAX) {
    fail('INVALID_INPUT', 'year must be an integer from 1900 to 9999');
  }
  return year;
}

function cloneBalances(rows: readonly TrialBalanceAccount[]): TrialBalanceAccount[] {
  return rows.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, balanceCents: r.balanceCents }));
}

function normalizeTb(rows: readonly TrialBalanceAccount[] | undefined): TrialBalanceAccount[] {
  const tb = [...(rows ?? [])];
  if (tb.length === 0) return tb;
  assertTrialBalanceAccounts(tb);
  assertTrialBalanceBalanced(tb);
  return cloneBalances(tb);
}

function normalizeMappings(raw: LeadSheetMappingInput | undefined): Record<string, string> {
  return { ...(normalizeLeadSheetMappings(raw) ?? {}) };
}

function assertUniqueChart(chart: readonly EngagementAccount[]): void {
  if (chart.length === 0) return;
  assertUniqueAccountCodes(chart.map((row) => row.accountCode), 'chart-of-accounts');
}

/** Resolve create-time TBs; Final FS never substitutes for Unadjusted or Adjusted. */
export function resolveCreateTrialBalances(input: CreateEngagementInput): EngagementTrialBalances {
  const unadjusted = normalizeTb(input.unadjustedTrialBalance ?? input.trialBalance);
  const trialBalance = input.trialBalance === undefined ? unadjusted : normalizeTb(input.trialBalance);
  const adjusted = input.adjustedTrialBalance === undefined ? unadjusted : normalizeTb(input.adjustedTrialBalance);
  const finalFs = input.finalFsTrialBalance === undefined ? adjusted : normalizeTb(input.finalFsTrialBalance);
  return { trialBalance, unadjustedTrialBalance: unadjusted, adjustedTrialBalance: adjusted, finalFsTrialBalance: finalFs };
}

/** Build a new unlocked engagement year from create input. */
export function buildNewEngagement(
  safeClient: string,
  input: CreateEngagementInput,
  tbs: EngagementTrialBalances,
): Engagement {
  const year = assertEngagementYear(input.year);
  const chart = [...(input.chartOfAccounts ?? [])];
  assertUniqueChart(chart);
  return {
    schemaVersion: '1.0.0',
    engagementId: safeClient + '-' + String(year),
    clientId: safeClient,
    year,
    periodEnd: assertIsoDate(input.periodEnd, 'periodEnd'),
    locked: false,
    clientMetadata: { displayName: assertNonEmptyText(input.clientMetadata.displayName, 'displayName') },
    chartOfAccounts: chart,
    leadSheetMappings: normalizeMappings(input.leadSheetMappings),
    permanentFileRefs: [...(input.permanentFileRefs ?? [])],
    trialBalance: tbs.trialBalance,
    unadjustedTrialBalance: tbs.unadjustedTrialBalance,
    adjustedTrialBalance: tbs.adjustedTrialBalance,
    finalFsTrialBalance: tbs.finalFsTrialBalance,
    openingBalances: [],
    priorYearComparativeBalances: [],
  };
}

function rolloverSources(prior: LoadedEngagement): RolloverTbSources {
  return {
    trialBalance: prior.trialBalance,
    ...(prior.unadjustedTrialBalance !== undefined ? { unadjustedTrialBalance: prior.unadjustedTrialBalance } : {}),
    ...(prior.adjustedTrialBalance !== undefined ? { adjustedTrialBalance: prior.adjustedTrialBalance } : {}),
    ...(prior.finalFsTrialBalance !== undefined ? { finalFsTrialBalance: prior.finalFsTrialBalance } : {}),
  };
}

/** Build the next-year engagement from Adjusted/Unadjusted TB; never from Final FS. */
export function buildRolledEngagement(prior: LoadedEngagement, nextYear: number): Engagement {
  const source = selectRolloverTrialBalance(rolloverSources(prior));
  const closed = closeProfitAndLossIntoRetainedEarnings(source, prior.leadSheetMappings);
  return {
    schemaVersion: '1.0.0',
    engagementId: prior.clientId + '-' + String(nextYear),
    clientId: prior.clientId,
    year: nextYear,
    periodEnd: String(nextYear) + prior.periodEnd.slice(4),
    locked: false,
    clientMetadata: { ...prior.clientMetadata },
    chartOfAccounts: prior.chartOfAccounts.map((a) => ({ ...a })),
    leadSheetMappings: { ...prior.leadSheetMappings },
    permanentFileRefs: [...prior.permanentFileRefs],
    trialBalance: cloneBalances(closed),
    unadjustedTrialBalance: cloneBalances(closed),
    adjustedTrialBalance: cloneBalances(closed),
    finalFsTrialBalance: cloneBalances(closed),
    openingBalances: cloneBalances(closed),
    priorYearComparativeBalances: cloneBalances(source),
  };
}
