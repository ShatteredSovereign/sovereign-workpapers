/**
 * CLI handlers for per-client books (client-tb, client-wip, client-og) and
 * year-end engagement create/rollover, with ACL + audit.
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
  createEngagement,
  getClientBooks,
  loadStore,
  rolloverEngagement,
  saveStore,
  setClientBooks,
  validateDoiDeck,
  type ClientOilGasWell,
  type EngagementAccount,
  type TrialBalanceAccount,
  type WipJobInput,
} from '../domain/index.ts';
import { normalizeLeadSheetMappings, type LeadSheetMappingInput } from '../domain/sheets/lead-sheets.ts';
import { assertTrialBalanceAccounts, assertTrialBalanceBalanced } from '../domain/trial-balance.ts';
import { parseCliIntFlag, parseNonNegIntFlag } from './flags.ts';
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

function parseYearFlag(flags: ReadonlyMap<string, string>, name: string): number {
  return parseCliIntFlag(requireSheetFlag(flags, name), name);
}

function optionalJsonArray(flags: ReadonlyMap<string, string>, name: string): unknown[] | undefined {
  const path = flags.get(name);
  if (path === undefined) return undefined;
  const parsed = parseJsonSafe(readBoundedUtf8(path));
  if (!Array.isArray(parsed)) fail('INVALID_INPUT', '--' + name + ' must contain a JSON array');
  return parsed as unknown[];
}

function optionalMappings(flags: ReadonlyMap<string, string>): Record<string, string> | undefined {
  const path = flags.get('mappings');
  if (path === undefined) return undefined;
  const parsed = parseJsonSafe(readBoundedUtf8(path));
  if (parsed === null || typeof parsed !== 'object') {
    fail('INVALID_INPUT', '--mappings must contain a JSON object or mapping table');
  }
  return { ...(normalizeLeadSheetMappings(parsed as LeadSheetMappingInput) ?? {}) };
}

function optionalPermanentFiles(flags: ReadonlyMap<string, string>): string[] | undefined {
  const refsRaw = flags.get('permanent-files');
  if (refsRaw === undefined) return undefined;
  return refsRaw.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

function engagementCreateInput(flags: ReadonlyMap<string, string>, year: number): {
  readonly clientId: string;
  readonly year: number;
  readonly periodEnd: string;
  readonly clientMetadata: { readonly displayName: string };
  readonly trialBalance?: TrialBalanceAccount[];
  readonly adjustedTrialBalance?: TrialBalanceAccount[];
  readonly chartOfAccounts?: EngagementAccount[];
  readonly leadSheetMappings?: Record<string, string>;
  readonly permanentFileRefs?: string[];
} {
  const tb = optionalJsonArray(flags, 'tb') as TrialBalanceAccount[] | undefined;
  const adjustedTb = optionalJsonArray(flags, 'adjusted-tb') as TrialBalanceAccount[] | undefined;
  const chart = optionalJsonArray(flags, 'chart') as EngagementAccount[] | undefined;
  const mappings = optionalMappings(flags);
  const refs = optionalPermanentFiles(flags);
  return {
    clientId: requireSheetFlag(flags, 'client'),
    year,
    periodEnd: flags.get('period') ?? String(year) + '-12-31',
    clientMetadata: { displayName: flags.get('name') ?? requireSheetFlag(flags, 'client') },
    ...(tb !== undefined ? { trialBalance: tb } : {}),
    ...(adjustedTb !== undefined ? { adjustedTrialBalance: adjustedTb } : {}),
    ...(chart !== undefined ? { chartOfAccounts: chart } : {}),
    ...(mappings !== undefined ? { leadSheetMappings: mappings } : {}),
    ...(refs !== undefined ? { permanentFileRefs: refs } : {}),
  };
}

/** Create a new engagement year for a client. */
export function cmdEngagementCreate(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = { dataDir, seat: parseSeatFromFlags(flags), store: loadStore(dataDir) };
  return createEngagement(ctx, engagementCreateInput(flags, parseYearFlag(flags, 'year')));
}

/** Roll a prior-year engagement forward and lock the prior year. */
export function cmdEngagementRollover(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const ctx = { dataDir, seat: parseSeatFromFlags(flags), store: loadStore(dataDir) };
  return rolloverEngagement(
    ctx,
    requireSheetFlag(flags, 'client'),
    parseYearFlag(flags, 'from-year'),
    parseYearFlag(flags, 'to-year'),
  );
}
