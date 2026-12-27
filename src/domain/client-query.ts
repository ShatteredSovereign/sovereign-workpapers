/**
 * Deterministic client-file YoY query helpers with exact clientId isolation.
 */
import { assertSafeId } from '../core/index.ts';
import { filterRecordsByClientId, isolateEngagementForClient, type ClientScopeOptions } from './client-scope.ts';
import type { BinderEngagement } from './binder-types.ts';
import type { WorkpapersStore } from './store.ts';
import type { TrialBalanceAccount } from './tick-types.ts';
import type { CustomSheet, CellTickmark, ReviewNote } from './sheets/types.ts';
import type { PjeSummary } from './sheets/pje-summary.ts';

function engagementsOf(store: WorkpapersStore): readonly BinderEngagement[] {
  return store.engagements ?? [];
}

function compareEngagements(a: BinderEngagement, b: BinderEngagement): number {
  if (a.year !== b.year) return a.year - b.year;
  return a.engagementId.localeCompare(b.engagementId);
}

/** List engagements for one client, sorted by year then engagementId. */
export function listClientEngagements(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): BinderEngagement[] {
  const safeClient = assertSafeId(clientId, 'clientId');
  return filterRecordsByClientId(engagementsOf(store), safeClient, options)
    .map((row) => isolateEngagementForClient(row, safeClient))
    .sort(compareEngagements);
}

/** List distinct engagement years for one client, sorted ascending. */
export function listClientYears(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): number[] {
  const years = new Set(listClientEngagements(store, clientId, options).map((row) => row.year));
  return [...years].sort((a, b) => a - b);
}

/** List trial-balance rows tagged for one client. */
export function listClientTrialBalances(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): TrialBalanceAccount[] {
  return filterRecordsByClientId(store.trialBalance, clientId, options);
}

/** List custom sheets tagged for one client. */
export function listClientCustomSheets(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): CustomSheet[] {
  return filterRecordsByClientId(store.customSheets ?? [], clientId, options);
}

/** List tickmarks tagged for one client. */
export function listClientTickmarks(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): CellTickmark[] {
  return filterRecordsByClientId(store.tickmarks ?? [], clientId, options);
}

/** List review notes tagged for one client. */
export function listClientReviewNotes(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): ReviewNote[] {
  return filterRecordsByClientId(store.reviewNotes ?? [], clientId, options);
}

/** List SUD schedules tagged for one client. */
export function listClientSudSchedules(
  store: WorkpapersStore,
  clientId: string,
  options?: ClientScopeOptions,
): PjeSummary[] {
  return filterRecordsByClientId(store.sudSchedules ?? [], clientId, options);
}
