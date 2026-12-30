/**
 * Fail-closed RBAC, 3-tier CPA review gating, and Client ACL enforcement for sovereign-workpapers.
 */
import { fail } from '../core/index.ts';
import type { ReviewAction, ReviewTier, SeatAclContext, WorkpapersAction, WorkpapersRole } from './types.ts';

const ROLE_PERMISSIONS: ReadonlyMap<WorkpapersRole, ReadonlySet<WorkpapersAction>> = new Map([
  ['owner', new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake', 'export_aje', 'manage_clients'])],
  ['partner', new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake', 'export_aje', 'manage_clients'])],
  ['reviewer', new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake'])],
  ['preparer', new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake'])],
  ['viewer', new Set<WorkpapersAction>(['view_workpapers', 'run_tie_out'])],
]);

const TIER_ROLES: ReadonlyMap<ReviewTier, ReadonlySet<WorkpapersRole>> = new Map([
  ['preparer', new Set<WorkpapersRole>(['owner', 'partner', 'reviewer', 'preparer'])],
  ['reviewer', new Set<WorkpapersRole>(['owner', 'partner', 'reviewer'])],
  ['partner', new Set<WorkpapersRole>(['owner', 'partner'])],
]);

const REVIEW_ACTION_ROLES: ReadonlyMap<ReviewAction, ReadonlySet<WorkpapersRole>> = new Map([
  ['clear_note', new Set<WorkpapersRole>(['owner', 'partner', 'reviewer'])],
  ['unlock_sheet', new Set<WorkpapersRole>(['owner', 'partner'])],
  ['save_firm_template', new Set<WorkpapersRole>(['owner', 'partner'])],
]);

/** Return true if role is allowed to perform action. */
export function canPerformWorkpapersAction(role: WorkpapersRole, action: WorkpapersAction): boolean {
  const allowed = ROLE_PERMISSIONS.get(role);
  return allowed !== undefined && allowed.has(action);
}

/** Fail closed with UNAUTHORIZED if role lacks permission for action. */
export function assertWorkpapersActionAllowed(role: WorkpapersRole, action: WorkpapersAction): void {
  if (!canPerformWorkpapersAction(role, action)) {
    fail('UNAUTHORIZED', 'Role "' + role + '" is not permitted to perform "' + action + '"');
  }
}

/** Return true if role may tick or sign off the given CPA review tier. */
export function canTickReviewTier(role: WorkpapersRole, tier: ReviewTier): boolean {
  const allowed = TIER_ROLES.get(tier);
  return allowed !== undefined && allowed.has(role);
}

/** Fail closed with UNAUTHORIZED if role cannot tick or sign off the given review tier. */
export function assertReviewTierAllowed(role: WorkpapersRole, tier: ReviewTier): void {
  if (!canTickReviewTier(role, tier)) {
    fail('UNAUTHORIZED', 'Role "' + role + '" is not permitted for "' + tier + '" review tier');
  }
}

/** Return true if role may perform a governed CPA review action (clear_note, unlock_sheet, save_firm_template). */
export function canPerformReviewAction(role: WorkpapersRole, action: ReviewAction): boolean {
  const allowed = REVIEW_ACTION_ROLES.get(action);
  return allowed !== undefined && allowed.has(role);
}

/** True when the seat has no explicit firm multi-seat ACL restriction. */
export function isUnrestrictedSeat(seat: SeatAclContext): boolean {
  return seat.unrestrictedClients === true;
}

/** Default solo/local seat: owner role with unrestricted workspace client access. */
export function defaultLocalSeat(seatId = 'local-owner'): SeatAclContext {
  return { seatId, role: 'owner', allowedClientIds: [], unrestrictedClients: true };
}

/** Return true iff seat is explicitly authorized to access targetClientId (fail-closed). */
export function canAccessClient(seat: SeatAclContext, targetClientId: string): boolean {
  if (isUnrestrictedSeat(seat)) return true;
  if (seat.allowedClientIds.length === 0) return false;
  return seat.allowedClientIds.includes(targetClientId);
}

/** Fail closed with ACL_DENIED if seat lacks access to targetClientId. */
export function assertClientAclAllowed(seat: SeatAclContext, targetClientId: string): void {
  if (!canAccessClient(seat, targetClientId)) {
    fail('ACL_DENIED', 'Seat "' + seat.seatId + '" is not authorized for client "' + targetClientId + '"');
  }
}
