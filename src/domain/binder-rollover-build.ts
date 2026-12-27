/**
 * Build next-year binder engagements and stripped workpaper templates.
 */
import { fail } from '../core/index.ts';
import { sha256Canonical } from './client-archive.ts';
import { closeProfitAndLossIntoRetainedEarnings, selectRolloverTrialBalance } from './engagement-close.ts';
import { stripSheetForRollover } from './binder-strip.ts';
import type { BinderEngagement, RolloverAuditTrail } from './binder-types.ts';
import type { TrialBalanceAccount } from './tick-types.ts';
import type { CustomSheet } from './sheets/types.ts';

const YEAR_MIN = 1900;
const YEAR_MAX = 9999;
const RE_NAME_RE = /retained earnings/i;

/** Validate an engagement year integer. */
export function assertBinderYear(year: number): number {
  if (!Number.isSafeInteger(year) || year < YEAR_MIN || year > YEAR_MAX) {
    fail('INVALID_INPUT', 'year must be an integer from 1900 to 9999');
  }
  return year;
}

function cloneBalances(rows: readonly TrialBalanceAccount[], clientId: string): TrialBalanceAccount[] {
  return rows
    .filter((row) => row.clientId === undefined || row.clientId === clientId)
    .map((row) => ({
      accountCode: row.accountCode,
      accountName: row.accountName,
      balanceCents: row.balanceCents,
      ...(row.clientId !== undefined ? { clientId: row.clientId } : {}),
      ...(row.engagementId !== undefined ? { engagementId: row.engagementId } : {}),
    }));
}

function retainedEarningsCents(rows: readonly TrialBalanceAccount[]): number {
  const named = rows.find((row) => RE_NAME_RE.test(row.accountName));
  if (named !== undefined) return named.balanceCents;
  return rows.find((row) => row.accountCode === '3100' || row.accountCode === '3900')?.balanceCents ?? 0;
}

function closedOpening(source: BinderEngagement): {
  readonly sourceTb: readonly TrialBalanceAccount[];
  readonly closed: TrialBalanceAccount[];
} {
  const sourceTb = selectRolloverTrialBalance({
    trialBalance: source.trialBalance,
    ...(source.unadjustedTrialBalance !== undefined ? { unadjustedTrialBalance: source.unadjustedTrialBalance } : {}),
    ...(source.adjustedTrialBalance !== undefined ? { adjustedTrialBalance: source.adjustedTrialBalance } : {}),
    ...(source.finalFsTrialBalance !== undefined ? { finalFsTrialBalance: source.finalFsTrialBalance } : {}),
  });
  return { sourceTb, closed: closeProfitAndLossIntoRetainedEarnings(sourceTb, source.leadSheetMappings) };
}

function rolloverTrail(source: BinderEngagement, targetYear: number, closed: readonly TrialBalanceAccount[]): RolloverAuditTrail {
  return {
    sourceYear: source.year,
    targetYear,
    sourceEngagementId: source.engagementId,
    sourceClientId: source.clientId ?? '',
    openingRetainedEarningsCents: retainedEarningsCents(closed),
    rolledAtUtc: String(targetYear) + '-01-01T00:00:00.000Z',
  };
}

/** Build the next-year engagement from a prior-year binder without mutating the source. */
export function buildRolledBinderEngagement(
  source: BinderEngagement,
  clientId: string,
  targetYear: number,
): BinderEngagement {
  const { sourceTb, closed } = closedOpening(source);
  const engagementId = clientId + '-' + String(targetYear);
  const draft: BinderEngagement = {
    ...source,
    schemaVersion: source.schemaVersion,
    engagementId,
    fileId: engagementId,
    clientId,
    year: targetYear,
    periodEnd: String(targetYear) + source.periodEnd.slice(4),
    locked: false,
    clientMetadata: { ...source.clientMetadata },
    chartOfAccounts: source.chartOfAccounts.map((row) => ({ ...row })),
    leadSheetMappings: { ...source.leadSheetMappings },
    permanentFileRefs: [...source.permanentFileRefs],
    trialBalance: cloneBalances(closed, clientId),
    unadjustedTrialBalance: cloneBalances(closed, clientId),
    adjustedTrialBalance: cloneBalances(closed, clientId),
    finalFsTrialBalance: cloneBalances(closed, clientId),
    openingBalances: cloneBalances(closed, clientId),
    priorYearComparativeBalances: cloneBalances(sourceTb, clientId),
    rolloverAuditTrail: rolloverTrail(source, targetYear, closed),
  };
  return { ...draft, contentSha256: sha256Canonical({ ...draft, contentSha256: undefined }) };
}

/** Carry stripped custom-sheet templates into the target engagement year. */
export function rollClientSheetTemplates(
  sheets: readonly CustomSheet[],
  clientId: string,
  sourceEngagementId: string,
  target: BinderEngagement,
): CustomSheet[] {
  return sheets
    .filter((sheet) => sheet.clientId === clientId && sheetBelongsToSource(sheet, sourceEngagementId))
    .map((sheet) => stripSheetForRollover(sheet, clientId, target.engagementId, target.periodEnd));
}

function sheetBelongsToSource(sheet: CustomSheet, sourceEngagementId: string): boolean {
  if (sheet.engagementId === undefined) return true;
  return sheet.engagementId === sourceEngagementId;
}
