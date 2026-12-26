/** Shared tick-and-tie types. Kept separate so ingest and reconcile do not cycle. */

/** Supported ERP source labels (open-ended sanitized string allowed). */
export type SubScheduleCategory = 'WIP' | 'OIL_GAS' | 'AP_AGING' | 'AR_AGING' | 'BANK_REC' | 'GENERAL';

/** Tie-out status badge emitted per control account. */
export type TieOutBadge = 'TIED' | 'VARIANCE' | 'MISSING_TB_ACCOUNT';

/** Normalized sub-schedule row after sanitization and money parsing. */
export interface SubScheduleRow {
  readonly accountCode: string;
  readonly description: string;
  readonly amountCents: number;
  readonly sourceErp: string;
  readonly category: SubScheduleCategory;
}

/** Result of ingesting an untrusted CSV, JSON, or PDF-text sub-schedule. */
export interface IngestedSubSchedule {
  readonly rows: readonly SubScheduleRow[];
  readonly strippedInvisibleCount: number;
  readonly injectionFlags: readonly string[];
}

/** Trial Balance / GL control account balance. */
export interface TrialBalanceAccount {
  readonly accountCode: string;
  readonly accountName: string;
  readonly balanceCents: number;
  readonly clientId?: string;
  readonly engagementId?: string;
}

/** Single reconciled control account tie-out line. */
export interface TickAndTieLine {
  readonly workpaperRef: string;
  readonly accountCode: string;
  readonly accountName: string;
  readonly category: SubScheduleCategory;
  readonly subScheduleTotalCents: number;
  readonly trialBalanceCents: number | null;
  readonly varianceCents: number;
  readonly isMaterial: boolean;
  readonly badge: TieOutBadge;
}

/** Full tick-and-tie reconciliation summary. */
export interface TickAndTieSummary {
  readonly materialityCents: number;
  readonly lines: readonly TickAndTieLine[];
  readonly tiedCount: number;
  readonly varianceCount: number;
  readonly missingTbCount: number;
  readonly materialVarianceCount: number;
  readonly unmappedTbAccounts: readonly string[];
}
