/**
 * Domain modules barrel export.
 */
export {
  AUDIT_GENESIS_HASH,
  appendAuditEntry,
  verifyAuditChain,
  type AuditAppendInput,
  type AuditEntry,
} from './audit.ts';
export {
  computeWipJob,
  computeWipSchedule,
  generateWipAdjustingEntries,
  type AccountingAjeLine,
  type SovereignAccountingAje,
  type WipJobInput,
  type WipJobResult,
  type WipScheduleSummary,
} from './wip.ts';
export {
  DEPLETION_TAXABLE_INCOME_CAP_FIXED8,
  LA_GAS_SEVERANCE_CENTS_PER_MCF,
  LA_OIL_SEVERANCE_FIXED8,
  STATUTORY_DEPLETION_RATE_FIXED8,
  computeDepletionSchedule,
  computeJibAndLos,
  computeProductionRun,
  validateDoiDeck,
  type DepletionInput,
  type DepletionResult,
  type DoiInterestType,
  type DoiOwnerInput,
  type JibLosInput,
  type JibLosResult,
  type OwnerJibShare,
  type OwnerRevenueShare,
  type ProductionRunInput,
  type ProductionRunResult,
  type ValidatedDoiDeck,
} from './oil-gas.ts';
export {
  ingestSubScheduleCsv,
  ingestSubScheduleJson,
  ingestSubSchedulePdfText,
} from './tick-ingest.ts';
export {
  reconcileTickAndTie,
  type IngestedSubSchedule,
  type SubScheduleCategory,
  type SubScheduleRow,
  type TickAndTieLine,
  type TickAndTieSummary,
  type TieOutBadge,
  type TrialBalanceAccount,
} from './tick-and-tie.ts';
export {
  assertTrialBalanceAccounts,
  assertTrialBalanceBalanced,
  detectUnmappedTbAccounts,
  assertMappedNonZeroAccounts,
  assertUniqueAccountCodes,
  assertUniqueTrialBalanceAccounts,
  summarizeTrialBalance,
  type TrialBalanceTotals,
} from './trial-balance.ts';
export { importTrialBalanceFile, importTrialBalanceText } from './tb-import.ts';
export {
  assembleLeadSheets,
  type LeadSheetBinder,
} from './sheets/lead-sheet-assembly.ts';
export {
  createDropRequest,
  openDropEnvelope,
  sealDropEnvelope,
  verifyDropPasscode,
  type DropRequest,
  type OpenedDropResult,
  type SealedDropEnvelope,
} from './encrypted-drop.ts';
export {
  classifyIntakeSubfolder,
  listAuthorizedClients,
  routeIntakeFile,
  type ClientRecord,
  type FiledIntakeRecord,
  type IntakeRouteInput,
  type IntakeRouteOutcome,
  type IntakeSubfolder,
} from './intake-routing.ts';
export {
  createEmptyStore,
  getClientBooks,
  initStore,
  loadStore,
  saveStore,
  setClientBooks,
  type ClientBooks,
  type ClientOilGasWell,
  type SheetAccess,
  type WorkpapersStore,
} from './store.ts';
export {
  ensureClientRecord,
  hydrateWorkspaceClients,
  mergeWorkspaceClients,
} from './workspace-clients.ts';
export {
  assertCanRegisterWorkspaceClient,
  canRegisterWorkspaceClient,
  registerWorkspaceClient,
  slugClientIdFromName,
  type RegisterClientInput,
} from './client-register.ts';
export {
  createEngagement,
  loadEngagement,
  rolloverEngagement,
  saveEngagement,
  type CreateEngagementInput,
  type Engagement,
  type EngagementAccess,
  type EngagementAccount,
  type EngagementClientMetadata,
} from './engagement.ts';
export {
  filterRecordsByClientId,
  findDualKeyRecord,
  recordMatchesClient,
  assertNoCrossClientRelabel,
  type ClientBinderTags,
  type ClientScopeOptions,
} from './client-scope.ts';
export {
  listClientEngagements,
  listClientYears,
  listClientTrialBalances,
  listClientCustomSheets,
  listClientTickmarks,
  listClientReviewNotes,
  listClientSudSchedules,
} from './client-query.ts';
export {
  rolloverEngagementBinder,
  rolloverClientEngagementYear,
  type BinderRolloverResult,
} from './binder-rollover.ts';
export {
  migrateWorkpapersStore,
  migrateBinderEngagement,
} from './binder-migrate.ts';
export {
  exportClientWorkpapersArchive,
  CLIENT_ARCHIVE_SCHEMA,
  type ClientWorkpapersArchive,
  type ClientArchiveArtifact,
} from './client-archive.ts';
export { verifyClientWorkpapersArchive } from './client-archive-verify.ts';
export {
  approveForensicAjes,
  assertAjeBalanced,
  draftProposedAje,
  classifyExternalVariance,
  classifyInternalVariance,
  exportApprovedAjes,
  importGeneralLedgerFile,
  importGeneralLedgerText,
  loadForensicBundleFile,
  parseForensicBundle,
  resolveForensicConfig,
  runForensicScan,
  type ForensicScanInput,
  type ForensicScanResult,
  type ProposedForensicAje,
} from './forensic/index.ts';
export { maskSensitiveDeep, assertNoUnmaskedPii } from './pii-mask.ts';
export {
  ENTITY_PROFILE_MAX_BYTES,
  ENTITY_PROFILE_SCHEMA,
  applyEntityProfile,
  engagementMetadataFromProfile,
  importEntityProfileFile,
  importEntityProfileValue,
  loadEntityProfile,
  maskClientRecord,
  maskEinTin,
  maskEngagementMetadata,
  maskEntityProfile,
  maskProfileText,
  maskSharedEntityProfile,
  maskStateAccount,
  maskedProfileMessage,
  ENTITY_PROFILE_FILENAME,
  readEntityProfileFile,
  saveEntityProfile,
  serializeEntityProfile,
  summarizeEntityProfile,
  validateEntityProfile,
  writeEntityProfileFile,
  type EntityProfile,
  type EntityProfileAddress,
  type EntityProfileImportSummary,
  type MaskedEntityProfile,
  type PublicClientRecord,
  type StateRegistration,
} from './entity-profile.ts';
export { isolateEngagementForClient, isolateNestedClientRecords } from './client-scope.ts';
export type {
  BinderEngagement,
  BinderRolloverInput,
  RolloverAuditTrail,
} from './binder-types.ts';
