/**
 * UI seat parsing for desktop launches. Owner and partner seats with no
 * --allowed-clients stay unrestricted. Reviewer, preparer, and viewer seats
 * with no --allowed-clients stay fail-closed and see no clients.
 * --all-clients lets any valid role see every client. Combining it with
 * --allowed-clients fails closed.
 */
import { fail } from '../core/index.ts';
import type { SeatAclContext, WorkpapersRole } from '../module-contract/index.ts';

const VALID_ROLES: ReadonlySet<string> = new Set(['owner', 'partner', 'reviewer', 'preparer', 'viewer']);
const UNRESTRICTED_ROLES: ReadonlySet<WorkpapersRole> = new Set(['owner', 'partner']);

function parseAllowedClientIds(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function parseUiRole(raw: string): WorkpapersRole {
  if (!VALID_ROLES.has(raw)) fail('INVALID_INPUT', 'Unknown role "' + raw + '"');
  return raw as WorkpapersRole;
}

function wantsAllClients(flags: ReadonlyMap<string, string>): boolean {
  if (!flags.has('all-clients')) return false;
  const raw = (flags.get('all-clients') ?? 'true').trim().toLowerCase();
  if (raw === '' || raw === 'true') return true;
  fail('INVALID_INPUT', 'Use --all-clients without a value');
}

function unrestrictedSeat(seatId: string, role: WorkpapersRole): SeatAclContext {
  return { seatId, role, allowedClientIds: [], unrestrictedClients: true };
}

function clientScopeFromFlags(
  flags: ReadonlyMap<string, string>,
  seatId: string,
  role: WorkpapersRole,
): SeatAclContext {
  const allClients = wantsAllClients(flags);
  if (allClients && flags.has('allowed-clients')) {
    fail('INVALID_INPUT', 'Use either --all-clients or --allowed-clients, not both');
  }
  if (allClients) return unrestrictedSeat(seatId, role);
  if (flags.has('allowed-clients')) {
    return { seatId, role, allowedClientIds: parseAllowedClientIds(flags.get('allowed-clients') ?? '') };
  }
  if (UNRESTRICTED_ROLES.has(role)) return unrestrictedSeat(seatId, role);
  return { seatId, role, allowedClientIds: [] };
}

/** Parse the seat used by `swp ui`, including desktop --seat/--role launches. */
export function parseUiSeatFromFlags(flags: ReadonlyMap<string, string>): SeatAclContext {
  const seatId = flags.get('seat') ?? 'local-owner';
  const role = parseUiRole(flags.get('role') ?? 'owner');
  return clientScopeFromFlags(flags, seatId, role);
}
