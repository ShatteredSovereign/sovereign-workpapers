/**
 * In-memory YoY engagement binder records stored on WorkpapersStore.
 */
import type { TrialBalanceAccount } from './tick-types.ts';
import type { CustomSheet, CellTickmark, ReviewNote } from './sheets/types.ts';
import type { PjeSummary } from './sheets/pje-summary.ts';

/** Client identity carried forward on engagement rollover. */
export interface BinderClientMetadata {
  readonly displayName: string;
}

/** Chart-of-accounts row with optional Spec E lead-sheet mapping. */
export interface BinderAccount {
  readonly accountCode: string;
  readonly accountName: string;
  readonly leadSheetCode?: string;
}

/** Explicit audit trail stamped onto a rolled-forward engagement. */
export interface RolloverAuditTrail {
  readonly sourceYear: number;
  readonly targetYear: number;
  readonly sourceEngagementId: string;
  readonly sourceClientId: string;
  readonly openingRetainedEarningsCents: number;
  readonly rolledAtUtc: string;
}

/** Store-backed engagement binder year, including optional YoY tags. */
export interface BinderEngagement {
  readonly schemaVersion: string;
  readonly engagementId: string;
  readonly fileId?: string;
  readonly clientId?: string;
  readonly year: number;
  readonly periodEnd: string;
  readonly locked: boolean;
  readonly clientMetadata: BinderClientMetadata;
  readonly chartOfAccounts: readonly BinderAccount[];
  readonly leadSheetMappings: Readonly<Record<string, string>>;
  readonly permanentFileRefs: readonly string[];
  readonly trialBalance: readonly TrialBalanceAccount[];
  readonly unadjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance?: readonly TrialBalanceAccount[];
  readonly openingBalances: readonly TrialBalanceAccount[];
  readonly priorYearComparativeBalances: readonly TrialBalanceAccount[];
  readonly rolloverAuditTrail?: RolloverAuditTrail;
  readonly contentSha256?: string;
  readonly [unknown: string]: unknown;
}

/** Optional binder collections persisted additively on WorkpapersStore. */
export interface ClientBinderCollections {
  readonly engagements?: readonly BinderEngagement[];
  readonly customSheets?: readonly CustomSheet[];
  readonly tickmarks?: readonly CellTickmark[];
  readonly reviewNotes?: readonly ReviewNote[];
  readonly sudSchedules?: readonly PjeSummary[];
}

/** Input for an idempotent YoY binder rollover. */
export interface BinderRolloverInput {
  readonly clientId: string;
  readonly sourceYear: number;
  readonly targetYear?: number;
}
