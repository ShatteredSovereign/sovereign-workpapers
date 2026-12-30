/**
 * CLI handlers for per-client books (client-tb, client-wip, client-og) and
 * year-end engagement create/rollover, with ACL + audit.
 */
export { cmdClientAdd, cmdClientList } from './commands-clients.ts';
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
  ensureClientRecord,
  getClientBooks,
  importTrialBalanceFile,
  importTrialBalanceText,
  loadStore,
  rolloverEngagement,
  saveStore,
  setClientBooks,
  validateDoiDeck,
  type ClientOilGasWell,
  type EngagementAccount,
  type TrialBalanceAccount,
  type EngagementClientMetadata,
  type EntityProfile,
  type WipJobInput,
} from '../domain/index.ts';
import {
  applyEntityProfileFlag,
  engagementMetadataFromFlags,
  maskEngagementForCli,
} from './profile-commands.ts';
import { normalizeLeadSheetMappings, type LeadSheetMappingInput } from '../domain/sheets/lead-sheets.ts';
import { assertTrialBalanceBalanced } from '../domain/trial-balance.ts';
import { parseCliIntFlag, parseNonNegIntFlag } from './flags.ts';
import { parseSeatFromFlags, requireSheetFlag } from './seat-flags.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
} from '../module-contract/index.ts';

export { parseSeatFromFlags, requireSheetFlag } from './seat-flags.ts';
export { cmdProfileImport } from './profile-commands.ts';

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
  const tb = importTrialBalanceText(raw);
  const totals = assertTrialBalanceBalanced(tb);
  const meta = parseOptionalTbMeta(flags);
  const store = loadStore(dataDir);
  ensureClientRecord(store, clientId);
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

function optionalTbFile(flags: ReadonlyMap<string, string>, name: string): TrialBalanceAccount[] | undefined {
  const path = flags.get(name);
  if (path === undefined) return undefined;
  return importTrialBalanceFile(path);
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

function engagementCreateInput(
  flags: ReadonlyMap<string, string>,
  year: number,
  profile: EntityProfile | undefined,
): {
  readonly clientId: string;
  readonly year: number;
  readonly periodEnd: string;
  readonly clientMetadata: EngagementClientMetadata;
  readonly trialBalance?: TrialBalanceAccount[];
  readonly adjustedTrialBalance?: TrialBalanceAccount[];
  readonly chartOfAccounts?: EngagementAccount[];
  readonly leadSheetMappings?: Record<string, string>;
  readonly permanentFileRefs?: string[];
} {
  const tb = optionalTbFile(flags, 'tb');
  const adjustedTb = optionalTbFile(flags, 'adjusted-tb');
  const chart = optionalJsonArray(flags, 'chart') as EngagementAccount[] | undefined;
  const mappings = optionalMappings(flags);
  const refs = optionalPermanentFiles(flags);
  return {
    clientId: requireSheetFlag(flags, 'client'),
    year,
    periodEnd: flags.get('period') ?? String(year) + '-12-31',
    clientMetadata: engagementMetadataFromFlags(flags, profile),
    ...(tb !== undefined ? { trialBalance: tb } : {}),
    ...(adjustedTb !== undefined ? { adjustedTrialBalance: adjustedTb } : {}),
    ...(chart !== undefined ? { chartOfAccounts: chart } : {}),
    ...(mappings !== undefined ? { leadSheetMappings: mappings } : {}),
    ...(refs !== undefined ? { permanentFileRefs: refs } : {}),
  };
}

/** Create a new engagement year for a client. */
export function cmdEngagementCreate(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const seat = parseSeatFromFlags(flags);
  const clientId = requireSheetFlag(flags, 'client');
  assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  assertClientAclAllowed(seat, clientId);
  const profile = applyEntityProfileFlag(flags, dataDir, clientId);
  const ctx = { dataDir, seat, store: loadStore(dataDir) };
  return maskEngagementForCli(createEngagement(ctx, engagementCreateInput(flags, parseYearFlag(flags, 'year'), profile)));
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
