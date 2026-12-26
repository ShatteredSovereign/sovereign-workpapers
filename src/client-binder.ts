/**
 * Public YoY client-binder, archive, changelog-delta, and What's New exports.
 */
export {
  filterRecordsByClientId,
  findDualKeyRecord,
  recordMatchesClient,
  assertNoCrossClientRelabel,
  listClientEngagements,
  listClientYears,
  listClientTrialBalances,
  listClientCustomSheets,
  listClientTickmarks,
  listClientReviewNotes,
  listClientSudSchedules,
  rolloverEngagementBinder,
  rolloverClientEngagementYear,
  migrateWorkpapersStore,
  migrateBinderEngagement,
  exportClientWorkpapersArchive,
  verifyClientWorkpapersArchive,
  maskSensitiveDeep,
  assertNoUnmaskedPii,
  CLIENT_ARCHIVE_SCHEMA,
  type ClientBinderTags,
  type ClientScopeOptions,
  type BinderEngagement,
  type BinderRolloverInput,
  type BinderRolloverResult,
  type RolloverAuditTrail,
  type ClientWorkpapersArchive,
  type ClientArchiveArtifact,
} from './domain/index.ts';
export {
  computeChangelogDelta,
  parseChangelog,
  type ChangelogDelta,
  type ChangelogVersion,
  type ReleaseManifest,
} from './support/changelog.ts';
export {
  assertWhatsNewStatePath,
  loadWhatsNewState,
  shouldShowWhatsNew,
  dismissWhatsNew,
  type WhatsNewState,
} from './support/whats-new.ts';
export { checkForUpdateOffline, type OfflineUpdateCheckResult } from './support/offline-update.ts';
