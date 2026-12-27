/**
 * Shared CLI seat ACL and required-flag parsers.
 */
import { fail } from '../core/index.ts';
import type { SeatAclContext, WorkpapersRole } from '../module-contract/index.ts';

const VALID_ROLES: ReadonlySet<string> = new Set(['owner', 'partner', 'reviewer', 'preparer', 'viewer']);

/** Parse seat ACL flags shared across sheet and client-books CLI commands. */
export function parseSeatFromFlags(flags: ReadonlyMap<string, string>): SeatAclContext {
  const seatId = flags.get('seat') ?? 'local-owner';
  const rawRole = flags.get('role') ?? 'owner';
  if (!VALID_ROLES.has(rawRole)) fail('INVALID_INPUT', `Unknown role "${rawRole}"`);
  const allowed = (flags.get('allowed-clients') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return { seatId, role: rawRole as WorkpapersRole, allowedClientIds: allowed };
}

/** Require a non-empty CLI flag. */
export function requireSheetFlag(flags: ReadonlyMap<string, string>, name: string): string {
  const val = flags.get(name);
  if (val === undefined || val === '') fail('INVALID_INPUT', `Missing required flag --${name}`);
  return val;
}
