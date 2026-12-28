/**
 * Shared types for deterministic forensic GL cleanup, YoY analytics, PBC, and AJE drafting.
 */
import type { AccountingAjeLine, SovereignAccountingAje } from '../wip.ts';
import type { TrialBalanceAccount } from '../tick-types.ts';

/** Two-tier tie-out badge: exact internal, rounding-tolerant external. */
export type ForensicBadge = 'TIED' | 'ROUNDING_VARIANCE' | 'CPA_EXCEPTION' | 'PBC_INQUIRY' | 'INFO';

/** Detector family identifiers used in findings and reports. */
export type ForensicFamily =
  | 'FIXED_ASSET'
  | 'RETAINED_EARNINGS'
  | 'YOY_ANALYTICS'
  | 'LOAN_ABNORMAL'
  | 'AJE_ENGINE';

/** Human sign-off status for auto-drafted correcting entries. */
export type ProposedAjeStatus = 'proposed' | 'approved' | 'rejected';

/** Chart-of-accounts classification used by detectors. */
export type AccountKind =
  | 'cash'
  | 'asset'
  | 'fixed_asset_cost'
  | 'accum_dep'
  | 'liability'
  | 'loan'
  | 'payroll_liability'
  | 'equity'
  | 'retained_earnings'
  | 'distribution'
  | 'revenue'
  | 'cogs'
  | 'expense'
  | 'repairs'
  | 'misc_income'
  | 'misc_expense'
  | 'interest_expense'
  | 'gain_loss'
  | 'other';

/** Configurable forensic scan thresholds. All money fields are integer cents. */
export interface ForensicScanConfig {
  readonly roundingToleranceCents: number;
  readonly minDollarVarianceCents: number;
  readonly minPercentVarianceBps: number;
  readonly deMinimisCapitalizationCents: number;
  readonly deMinimisCapitalizationHighCents: number;
  readonly stalePayrollDays: number;
  readonly asOfDate: string;
  readonly periodStart: string;
}

/** One imported general-ledger posting. */
export interface ForensicGlLine {
  readonly lineId: string;
  readonly txnId: string;
  readonly date: string;
  readonly accountCode: string;
  readonly accountName: string;
  readonly debitCents: number;
  readonly creditCents: number;
  readonly memo: string;
  readonly vendor: string;
}

/** Optional client fixed-asset rollforward schedule (integer cents). */
export interface FixedAssetScheduleInput {
  readonly beginningCostCents: number;
  readonly beginningAccumDepCents: number;
  readonly additionsCents: number;
  readonly disposalsCostCents: number;
  readonly disposalsAccumDepCents: number;
  readonly depreciationCents: number;
  readonly endingCostCents: number;
  readonly endingAccumDepCents: number;
}

/** Optional retained-earnings rollforward inputs (integer cents). */
export interface RetainedEarningsInput {
  readonly priorEndingRetainedEarningsCents: number;
  readonly priorNetIncomeCents: number;
  readonly distributionsCents: number;
  readonly currentBeginningRetainedEarningsCents: number;
}

/** External prior-return / client-document amounts for rounding-tolerant tie-out. */
export interface PriorReturnTieOutInput {
  readonly endingRetainedEarningsCents: number | null;
  readonly fixedAssetCostCents: number | null;
  readonly accumDepCents: number | null;
}

/** Untrusted forensic scan bundle after import normalization. */
export interface ForensicScanInput {
  readonly asOfDate: string;
  readonly periodStart: string;
  readonly sourceErp: string;
  readonly currentTb: readonly TrialBalanceAccount[];
  readonly priorTb: readonly TrialBalanceAccount[];
  readonly gl: readonly ForensicGlLine[];
  readonly fixedAssetSchedule: FixedAssetScheduleInput | null;
  readonly retainedEarnings: RetainedEarningsInput | null;
  readonly priorReturn: PriorReturnTieOutInput | null;
  readonly config: ForensicScanConfig;
}

/** One deterministic forensic finding. */
export interface ForensicFinding {
  readonly findingId: string;
  readonly family: ForensicFamily;
  readonly badge: ForensicBadge;
  readonly title: string;
  readonly detail: string;
  readonly amountCents: number;
  readonly accountCode: string;
  readonly accountName: string;
  readonly supportingLineIds: readonly string[];
  readonly auditNotes: readonly string[];
}

/** Structured Client Questions (PBC) row. */
export interface PbcQuestion {
  readonly questionId: string;
  readonly accountCode: string;
  readonly accountName: string;
  readonly date: string;
  readonly vendorOrMemo: string;
  readonly amountCents: number;
  readonly yoyDeltaCents: number;
  readonly prompt: string;
}

/** Year-over-year analytical procedure line. */
export interface YoyLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly statement: 'BS' | 'PL';
  readonly currentCents: number;
  readonly priorCents: number;
  readonly deltaCents: number;
  readonly deltaBps: number | null;
  readonly flag: 'NONE' | 'VARIANCE' | 'NEW' | 'DISAPPEARED';
}

/** Computed fixed-asset rollforward with GL/TB tie-out. */
export interface FaRollforwardResult {
  readonly beginningCostCents: number;
  readonly additionsCents: number;
  readonly disposalsCostCents: number;
  readonly endingCostCents: number;
  readonly computedEndingCostCents: number;
  readonly costVarianceCents: number;
  readonly beginningAccumDepCents: number;
  readonly depreciationCents: number;
  readonly disposalsAccumDepCents: number;
  readonly endingAccumDepCents: number;
  readonly computedEndingAccumDepCents: number;
  readonly accumVarianceCents: number;
  readonly tbCostCents: number;
  readonly tbAccumDepCents: number;
  readonly badge: ForensicBadge;
}

/** Computed retained-earnings rollforward. */
export interface ReRollforwardResult {
  readonly priorEndingRetainedEarningsCents: number;
  readonly priorNetIncomeCents: number;
  readonly distributionsCents: number;
  readonly expectedBeginningCents: number;
  readonly currentBeginningRetainedEarningsCents: number;
  readonly breakCents: number;
  readonly badge: ForensicBadge;
}

/** Auto-drafted correcting AJE awaiting CPA sign-off. */
export interface ProposedForensicAje {
  readonly ajeId: string;
  readonly status: ProposedAjeStatus;
  readonly detector: string;
  readonly workpaperRef: string;
  readonly entryDate: string;
  readonly description: string;
  readonly lines: readonly AccountingAjeLine[];
  readonly totalDebitCents: number;
  readonly totalCreditCents: number;
  readonly supportingLineIds: readonly string[];
  readonly auditNotes: readonly string[];
}

/** PII-redacted hook for optional sovereign-model-router BYOK escalation. */
export interface EscalationCandidate {
  readonly candidateId: string;
  readonly reason: string;
  readonly redactedPrompt: string;
  readonly findingIds: readonly string[];
}

/** Full deterministic forensic scan output. */
export interface ForensicScanResult {
  readonly schema: 'sovereign.workpapers.forensic.v1';
  readonly asOfDate: string;
  readonly sourceErp: string;
  readonly config: ForensicScanConfig;
  readonly findings: readonly ForensicFinding[];
  readonly pbcQuestions: readonly PbcQuestion[];
  readonly proposedAjes: readonly ProposedForensicAje[];
  readonly yoyLines: readonly YoyLine[];
  readonly faRollforward: FaRollforwardResult | null;
  readonly reRollforward: ReRollforwardResult | null;
  readonly escalationCandidates: readonly EscalationCandidate[];
  readonly reportText: string;
}

/** CPA-approved export payload compatible with sovereign-accounting. */
export interface ApprovedAjeExport {
  readonly schema: 'sovereign.workpapers.forensic-aje-export.v1';
  readonly approvedBySeat: string;
  readonly entries: readonly SovereignAccountingAje[];
}
