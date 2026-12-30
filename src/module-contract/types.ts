/**
 * sovereign.module.v1 contract types for sovereign-workpapers bolt-in discovery.
 */

export const SOVEREIGN_MODULE_CONTRACT = 'sovereign.module.v1' as const;
export const WORKPAPERS_CONTRACT_TAG = 'sovereign.workpapers.v1' as const;

/** Seat roles recognized by the Firm Server RBAC gate. */
export type WorkpapersRole = 'owner' | 'partner' | 'reviewer' | 'preparer' | 'viewer';

/** Three-tier CPA workpaper review sign-off hierarchy. */
export type ReviewTier = 'preparer' | 'reviewer' | 'partner';

/** Governed CPA review workflow actions beyond base schedule editing. */
export type ReviewAction = 'clear_note' | 'unlock_sheet' | 'save_firm_template';

/** Auditable actions gated by RBAC. */
export type WorkpapersAction =
  | 'view_workpapers'
  | 'edit_schedules'
  | 'run_tie_out'
  | 'manage_drops'
  | 'route_intake'
  | 'export_aje'
  | 'manage_clients';

/** Caller seat context carrying RBAC role and explicit Client ACL list. */
export interface SeatAclContext {
  readonly seatId: string;
  readonly role: WorkpapersRole;
  readonly allowedClientIds: readonly string[];
  /** Solo/local seats with no firm ACL restriction may access every workspace client. */
  readonly unrestrictedClients?: boolean;
}

/** Canonical module manifest registered with sovereign-accounting. */
export interface ModuleManifest {
  readonly contract: typeof SOVEREIGN_MODULE_CONTRACT;
  readonly moduleContractTag: typeof WORKPAPERS_CONTRACT_TAG;
  readonly id: 'workpapers';
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly required: boolean;
  readonly defaultEnabled: boolean;
  readonly navRoutes: readonly string[];
  readonly dataTables: readonly string[];
}

/** Optional host context supplied when bolted into sovereign-accounting. */
export interface SuiteContextState {
  readonly activeCompanyId?: string | null;
  readonly activeBooksPath?: string | null;
}
