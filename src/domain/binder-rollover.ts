/**
 * Idempotent YoY engagement binder rollover with dual-key client isolation.
 * Prior-year records stay immutable.
 */
import { assertSafeId, fail } from '../core/index.ts';
import { findDualKeyRecord, isolateEngagementForClient } from './client-scope.ts';
import { listClientCustomSheets, listClientEngagements } from './client-query.ts';
import {
  assertBinderYear,
  buildRolledBinderEngagement,
  rollClientSheetTemplates,
} from './binder-rollover-build.ts';
import type { BinderEngagement, BinderRolloverInput } from './binder-types.ts';
import type { WorkpapersStore } from './store.ts';
import type { CustomSheet } from './sheets/types.ts';

/** Result of an idempotent YoY binder rollover. */
export interface BinderRolloverResult {
  readonly store: WorkpapersStore;
  readonly source: BinderEngagement;
  readonly engagement: BinderEngagement;
  readonly idempotent: boolean;
}

function sourceEngagement(store: WorkpapersStore, clientId: string, sourceYear: number): BinderEngagement {
  const found = listClientEngagements(store, clientId).find((row) => row.year === sourceYear);
  if (found === undefined) fail('NOT_FOUND', 'Source engagement year not found for client');
  return found;
}

function targetYearOf(input: BinderRolloverInput): number {
  const sourceYear = assertBinderYear(input.sourceYear);
  const targetYear = assertBinderYear(input.targetYear ?? sourceYear + 1);
  if (targetYear <= sourceYear) fail('INVALID_INPUT', 'targetYear must be greater than sourceYear');
  return targetYear;
}

function existingTarget(
  store: WorkpapersStore,
  clientId: string,
  targetYear: number,
): BinderEngagement | undefined {
  const engagementId = clientId + '-' + String(targetYear);
  const dual = findDualKeyRecord(store.engagements ?? [], clientId, engagementId);
  if (dual !== undefined) return dual;
  return listClientEngagements(store, clientId).find((row) => row.year === targetYear);
}

function appendRolledSheets(
  store: WorkpapersStore,
  clientId: string,
  source: BinderEngagement,
  target: BinderEngagement,
): readonly CustomSheet[] {
  const existing = store.customSheets ?? [];
  const already = existing.some((sheet) => sheet.clientId === clientId && sheet.engagementId === target.engagementId);
  if (already) return existing;
  const rolled = rollClientSheetTemplates(
    listClientCustomSheets(store, clientId),
    clientId,
    source.engagementId,
    target,
  );
  return [...existing, ...rolled];
}

function withRolledStore(
  store: WorkpapersStore,
  next: BinderEngagement,
  sheets: readonly CustomSheet[],
): WorkpapersStore {
  return {
    ...store,
    engagements: [...(store.engagements ?? []), next],
    customSheets: sheets,
  };
}

/** Idempotent YoY binder rollover from sourceYear to targetYear. */
export function rolloverClientEngagementYear(
  store: WorkpapersStore,
  input: BinderRolloverInput,
): BinderRolloverResult {
  const clientId = assertSafeId(input.clientId, 'clientId');
  const sourceYear = assertBinderYear(input.sourceYear);
  const targetYear = targetYearOf(input);
  const source = isolateEngagementForClient(sourceEngagement(store, clientId, sourceYear), clientId);
  const existing = existingTarget(store, clientId, targetYear);
  if (existing !== undefined) {
    return { store, source, engagement: existing, idempotent: true };
  }
  const engagement = buildRolledBinderEngagement(source, clientId, targetYear);
  const sheets = appendRolledSheets(store, clientId, source, engagement);
  return { store: withRolledStore(store, engagement, sheets), source, engagement, idempotent: false };
}

/** Alias for rolloverClientEngagementYear. */
export const rolloverEngagementBinder = rolloverClientEngagementYear;
