/**
 * Fail-closed RBAC and Client ACL enforcement for sovereign-workpapers.
 */
import { fail } from '../core/index.ts';
import type { SeatAclContext, WorkpapersAction, WorkpapersRole } from './types.ts';

const ROLE_PERMISSIONS: ReadonlyMap<WorkpapersRole, ReadonlySet<WorkpapersAction>> = new Map([
  [
    'owner',
    new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake', 'export_aje']),
  ],
  [
    'partner',
    new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake', 'export_aje']),
  ],
  [
    'preparer',
    new Set<WorkpapersAction>(['view_workpapers', 'edit_schedules', 'run_tie_out', 'manage_drops', 'route_intake']),
  ],
  ['viewer', new Set<WorkpapersAction>(['view_workpapers', 'run_tie_out'])],
]);

/** Return true if role is allowed to perform action. */
export function canPerformWorkpapersAction(role: WorkpapersRole, action: WorkpapersAction): boolean {
  const allowed = ROLE_PERMISSIONS.get(role);
  return allowed !== undefined && allowed.has(action);
}

/** Fail closed with UNAUTHORIZED if role lacks permission for action. */
export function assertWorkpapersActionAllowed(role: WorkpapersRole, action: WorkpapersAction): void {
  if (!canPerformWorkpapersAction(role, action)) {
    fail('UNAUTHORIZED', `Role "${role}" is not permitted to perform "${action}"`);
  }
}

/** Return true iff seat is explicitly authorized to access targetClientId (fail-closed). */
export function canAccessClient(seat: SeatAclContext, targetClientId: string): boolean {
  if (seat.allowedClientIds.length === 0) return false;
  return seat.allowedClientIds.includes(targetClientId);
}

/** Fail closed with ACL_DENIED if seat lacks access to targetClientId. */
export function assertClientAclAllowed(seat: SeatAclContext, targetClientId: string): void {
  if (!canAccessClient(seat, targetClientId)) {
    fail('ACL_DENIED', `Seat "${seat.seatId}" is not authorized for client "${targetClientId}"`);
  }
}
