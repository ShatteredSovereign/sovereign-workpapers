/**
 * sovereign.module.v1 barrel export.
 */
export {
  SOVEREIGN_MODULE_CONTRACT,
  WORKPAPERS_CONTRACT_TAG,
  type ModuleManifest,
  type ReviewAction,
  type ReviewTier,
  type SeatAclContext,
  type SuiteContextState,
  type WorkpapersAction,
  type WorkpapersRole,
} from './types.ts';
export { WORKPAPERS_MANIFEST, resolveModuleDataDir } from './manifest.ts';
export {
  assertClientAclAllowed,
  assertReviewTierAllowed,
  assertWorkpapersActionAllowed,
  canAccessClient,
  canPerformReviewAction,
  canPerformWorkpapersAction,
  canTickReviewTier,
  defaultLocalSeat,
  isUnrestrictedSeat,
} from './rbac.ts';
