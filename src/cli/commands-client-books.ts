/**
 * CLI handlers for per-client books (client-tb, client-wip, client-og) with ACL + audit.
 */
import { createHash } from 'node:crypto';
import {
  assertIsoDate,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
} from '../core/index.ts';
import {
  appendAuditEntry,
  getClientBooks,
  loadStore,
  saveStore,
  setClientBooks,
  validateDoiDeck,
  type ClientOilGasWell,
  type TrialBalanceAccount,
  type WipJobInput,
} from '../domain/index.ts';
import { assertTrialBalanceAccounts, assertTrialBalanceBalanced } from '../domain/trial-balance.ts';
import { parseNonNegIntFlag } from './flags.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type SeatAclContext,
  type WorkpapersRole,
} from '../module-contract/index.ts';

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

function sha256Text(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function parseOptionalTbMeta(flags: ReadonlyMap<string, string>): { tbAsOfDate?: string; materialityCents?: number } {
  const asOfRaw = flags.get('as-of');
  const matRaw = flags.get('materiality-cents');
  return {
    ...(asOfRaw !== undefined ? { tbAsOfDate: assertIsoDate(asOfRaw, 'as-of') } : {}),
    ...(matRaw !== undefined ? { materialityCents: parseNonNegIntFlag(matRaw, 'materiality-cents') } : {}),
  };
}

/** Load a client's per-client Trial Balance into store.clientBooks[clientId]. */
export function cmdClientTb(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const seat = parseSeatFromFlags(flags);
  const clientId = requireSheetFlag(flags, 'client');
  assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  assertClientAclAllowed(seat, clientId);
  const raw = readBoundedUtf8(requireSheetFlag(flags, 'tb'));
  const tb = parseJsonSafe(raw) as TrialBalanceAccount[];
  if (!Array.isArray(tb)) fail('INVALID_INPUT', 'Client TB JSON must be an array');
  assertTrialBalanceAccounts(tb);
  const totals = assertTrialBalanceBalanced(tb);
  const meta = parseOptionalTbMeta(flags);
  const store = loadStore(dataDir);
  const prev = getClientBooks(store, clientId) ?? {};
  const nextStore = setClientBooks(store, clientId, { ...prev, trialBalance: tb, ...meta });
  appendAuditEntry(nextStore.auditLog, {
    seatId: seat.seatId,
    action: 'CLIENT_BOOKS_UPDATED',
    clientId,
    sha256: sha256Text(raw),
    detail: `Loaded ${tb.length} TB accounts for ${clientId}`,
  });
  saveStore(dataDir, nextStore);
  return {
    clientId,
    accountCount: tb.length,
    tbAsOfDate: meta.tbAsOfDate ?? prev.tbAsOfDate ?? null,
    debitCents: totals.debitCents,
    creditCents: totals.creditCents,
  };
}

/** Load a client's per-client WIP jobs into store.clientBooks[clientId]. */
export function cmdClientWip(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const seat = parseSeatFromFlags(flags);
  const clientId = requireSheetFlag(flags, 'client');
  assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  assertClientAclAllowed(seat, clientId);
  const raw = readBoundedUtf8(requireSheetFlag(flags, 'input'));
  const jobs = parseJsonSafe(raw) as WipJobInput[];
  if (!Array.isArray(jobs)) fail('INVALID_INPUT', 'Client WIP JSON must be an array');
  const asOf = assertIsoDate(flags.get('as-of') ?? '2026-12-31', 'as-of');
  const store = loadStore(dataDir);
  const prev = getClientBooks(store, clientId) ?? {};
  const nextStore = setClientBooks(store, clientId, { ...prev, wipAsOfDate: asOf, wipJobs: jobs });
  appendAuditEntry(nextStore.auditLog, {
    seatId: seat.seatId,
    action: 'CLIENT_BOOKS_UPDATED',
    clientId,
    sha256: sha256Text(raw),
    detail: `Loaded ${jobs.length} WIP jobs for ${clientId}`,
  });
  saveStore(dataDir, nextStore);
  return { clientId, jobCount: jobs.length, wipAsOfDate: asOf };
}

/** Load a client's per-client Oil & Gas well inputs into store.clientBooks[clientId]. */
export function cmdClientOg(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const seat = parseSeatFromFlags(flags);
  const clientId = requireSheetFlag(flags, 'client');
  assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  assertClientAclAllowed(seat, clientId);
  const raw = readBoundedUtf8(requireSheetFlag(flags, 'input'));
  const parsed = parseJsonSafe(raw) as {
    readonly wellId: string;
    readonly wellName: string;
    readonly owners: Parameters<typeof validateDoiDeck>[2];
    readonly production?: ClientOilGasWell['production'];
    readonly jib?: ClientOilGasWell['jib'];
    readonly depletion?: ClientOilGasWell['depletion'];
  };
  const deck = validateDoiDeck(parsed.wellId, parsed.wellName, parsed.owners);
  const well: ClientOilGasWell = {
    wellId: deck.wellId,
    deck,
    ...(parsed.production !== undefined ? { production: parsed.production } : {}),
    ...(parsed.jib !== undefined ? { jib: parsed.jib } : {}),
    ...(parsed.depletion !== undefined ? { depletion: parsed.depletion } : {}),
  };
  const store = loadStore(dataDir);
  const prev = getClientBooks(store, clientId) ?? {};
  const existing = (prev.oilGas ?? []).filter((w) => w.wellId !== well.wellId);
  const nextStore = setClientBooks(store, clientId, { ...prev, oilGas: [...existing, well] });
  appendAuditEntry(nextStore.auditLog, {
    seatId: seat.seatId,
    action: 'CLIENT_BOOKS_UPDATED',
    clientId,
    sha256: sha256Text(raw),
    detail: `Loaded Oil & Gas well ${well.wellId} for ${clientId}`,
  });
  saveStore(dataDir, nextStore);
  return { clientId, wellId: well.wellId };
}
