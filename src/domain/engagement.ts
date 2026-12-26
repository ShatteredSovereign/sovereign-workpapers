/**
 * Year-end CPA engagement files: create, lock, and roll forward into the next year
 * while keeping the prior-year engagement immutable.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertInsideRoot,
  assertIsoDate,
  assertNonEmptyText,
  assertSafeId,
  ensureSafeDir,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../core/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type SeatAclContext,
} from '../module-contract/index.ts';
import { appendAuditEntry } from './audit.ts';
import { saveStore, type WorkpapersStore } from './store.ts';
import { closeProfitAndLossIntoRetainedEarnings, selectRolloverTrialBalance } from './engagement-close.ts';
import { normalizeLeadSheetMappings, type LeadSheetMappingInput } from './sheets/lead-sheets.ts';
import {
  assertTrialBalanceAccounts,
  assertTrialBalanceBalanced,
  assertUniqueAccountCodes,
} from './trial-balance.ts';
import type { TrialBalanceAccount } from './tick-types.ts';

/** Client identity carried forward on engagement rollover. */
export interface EngagementClientMetadata {
  readonly displayName: string;
}

/** Chart-of-accounts row with optional Spec E lead-sheet mapping. */
export interface EngagementAccount {
  readonly accountCode: string;
  readonly accountName: string;
  readonly leadSheetCode?: string;
}

/** Persisted year-end engagement binder. */
export interface Engagement {
  readonly schemaVersion: '1.0.0';
  readonly engagementId: string;
  readonly clientId: string;
  readonly year: number;
  readonly periodEnd: string;
  readonly locked: boolean;
  readonly clientMetadata: EngagementClientMetadata;
  readonly chartOfAccounts: readonly EngagementAccount[];
  readonly leadSheetMappings: Readonly<Record<string, string>>;
  readonly permanentFileRefs: readonly string[];
  readonly trialBalance: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly openingBalances: readonly TrialBalanceAccount[];
  readonly priorYearComparativeBalances: readonly TrialBalanceAccount[];
}

/** Workspace access for engagement mutations. */
export interface EngagementAccess {
  readonly dataDir: string;
  readonly seat: SeatAclContext;
  readonly store: WorkpapersStore;
}

/** Input used to open a new engagement year. */
export interface CreateEngagementInput {
  readonly clientId: string;
  readonly year: number;
  readonly periodEnd: string;
  readonly clientMetadata: EngagementClientMetadata;
  readonly chartOfAccounts?: readonly EngagementAccount[];
  readonly leadSheetMappings?: LeadSheetMappingInput;
  readonly permanentFileRefs?: readonly string[];
  readonly trialBalance?: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance?: readonly TrialBalanceAccount[];
}

const YEAR_MIN = 1900;
const YEAR_MAX = 9999;

function assertYear(year: number): number {
  if (!Number.isSafeInteger(year) || year < YEAR_MIN || year > YEAR_MAX) {
    fail('INVALID_INPUT', 'year must be an integer from 1900 to 9999');
  }
  return year;
}

function sha256Text(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function resolveEngagementPath(dataDir: string, clientId: string, year: number): string {
  const safeClient = assertSafeId(clientId, 'clientId');
  const root = ensureSafeDir(dataDir);
  const dir = ensureSafeDir(assertInsideRoot(root, join('clients', safeClient, 'engagements')));
  return assertInsideRoot(dir, String(assertYear(year)) + '.json');
}

function gateEngagement(ctx: EngagementAccess, clientId: string, action: 'view_workpapers' | 'edit_schedules'): string {
  assertWorkpapersActionAllowed(ctx.seat.role, action);
  const safeClient = assertSafeId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  return safeClient;
}

function cloneBalances(rows: readonly TrialBalanceAccount[]): TrialBalanceAccount[] {
  return rows.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, balanceCents: r.balanceCents }));
}

function readEngagementFile(filePath: string): Engagement {
  if (!existsSync(filePath)) fail('NOT_FOUND', 'Engagement not found at ' + filePath);
  const parsed = parseJsonSafe(readBoundedUtf8(filePath));
  if (parsed === null || typeof parsed !== 'object') fail('INVALID_INPUT', 'Unsupported or corrupted engagement schema');
  const rec = parsed as Record<string, unknown>;
  if (rec['schemaVersion'] !== '1.0.0') fail('INVALID_INPUT', 'Unsupported or corrupted engagement schema');
  return parsed as Engagement;
}

function writeEngagement(filePath: string, engagement: Engagement): string {
  writeJsonAtomic(filePath, engagement);
  return sha256Text(JSON.stringify(engagement));
}

function recordEngagementAudit(
  ctx: EngagementAccess,
  meta: { readonly clientId: string; readonly action: string; readonly sha256: string; readonly detail: string },
): void {
  appendAuditEntry(ctx.store.auditLog, { seatId: ctx.seat.seatId, ...meta });
  saveStore(ctx.dataDir, ctx.store);
}

function normalizeTb(rows: readonly TrialBalanceAccount[] | undefined): TrialBalanceAccount[] {
  const tb = [...(rows ?? [])];
  if (tb.length === 0) return tb;
  assertTrialBalanceAccounts(tb);
  assertTrialBalanceBalanced(tb);
  return cloneBalances(tb);
}

function normalizeMappings(raw: LeadSheetMappingInput | undefined): Record<string, string> {
  return { ...(normalizeLeadSheetMappings(raw) ?? {}) };
}

function assertUniqueChart(chart: readonly EngagementAccount[]): void {
  if (chart.length === 0) return;
  assertUniqueAccountCodes(chart.map((row) => row.accountCode), 'chart-of-accounts');
}

function buildNewEngagement(
  safeClient: string,
  input: CreateEngagementInput,
  tb: readonly TrialBalanceAccount[],
  adjusted: readonly TrialBalanceAccount[],
): Engagement {
  const year = assertYear(input.year);
  const chart = [...(input.chartOfAccounts ?? [])];
  assertUniqueChart(chart);
  return {
    schemaVersion: '1.0.0',
    engagementId: safeClient + '-' + String(year),
    clientId: safeClient,
    year,
    periodEnd: assertIsoDate(input.periodEnd, 'periodEnd'),
    locked: false,
    clientMetadata: { displayName: assertNonEmptyText(input.clientMetadata.displayName, 'displayName') },
    chartOfAccounts: chart,
    leadSheetMappings: normalizeMappings(input.leadSheetMappings),
    permanentFileRefs: [...(input.permanentFileRefs ?? [])],
    trialBalance: tb,
    adjustedTrialBalance: adjusted,
    openingBalances: [],
    priorYearComparativeBalances: [],
  };
}

function buildRolledEngagement(prior: Engagement, nextYear: number): Engagement {
  const source = selectRolloverTrialBalance(prior.trialBalance, prior.adjustedTrialBalance);
  const closed = closeProfitAndLossIntoRetainedEarnings(source, prior.leadSheetMappings);
  return {
    schemaVersion: '1.0.0',
    engagementId: prior.clientId + '-' + String(nextYear),
    clientId: prior.clientId,
    year: nextYear,
    periodEnd: String(nextYear) + prior.periodEnd.slice(4),
    locked: false,
    clientMetadata: { ...prior.clientMetadata },
    chartOfAccounts: prior.chartOfAccounts.map((a) => ({ ...a })),
    leadSheetMappings: { ...prior.leadSheetMappings },
    permanentFileRefs: [...prior.permanentFileRefs],
    trialBalance: cloneBalances(closed),
    adjustedTrialBalance: cloneBalances(closed),
    openingBalances: cloneBalances(closed),
    priorYearComparativeBalances: cloneBalances(source),
  };
}

/** Load one engagement year for an authorized client. */
export function loadEngagement(ctx: EngagementAccess, clientId: string, year: number): Engagement {
  const safeClient = gateEngagement(ctx, clientId, 'view_workpapers');
  return readEngagementFile(resolveEngagementPath(ctx.dataDir, safeClient, year));
}

/** Create a new unlocked engagement year. */
export function createEngagement(ctx: EngagementAccess, input: CreateEngagementInput): Engagement {
  const safeClient = gateEngagement(ctx, input.clientId, 'edit_schedules');
  const year = assertYear(input.year);
  const filePath = resolveEngagementPath(ctx.dataDir, safeClient, year);
  if (existsSync(filePath)) fail('INVALID_INPUT', 'Engagement ' + safeClient + ' ' + String(year) + ' already exists');
  const tb = normalizeTb(input.trialBalance);
  const adjusted = input.adjustedTrialBalance === undefined ? tb : normalizeTb(input.adjustedTrialBalance);
  const engagement = buildNewEngagement(safeClient, input, tb, adjusted);
  const sha256 = writeEngagement(filePath, engagement);
  recordEngagementAudit(ctx, {
    clientId: safeClient, action: 'ENGAGEMENT_CREATED', sha256, detail: 'Created engagement ' + engagement.engagementId,
  });
  return engagement;
}

/** Persist mutations to an unlocked engagement; locked years fail closed. */
export function saveEngagement(ctx: EngagementAccess, engagement: Engagement): Engagement {
  const safeClient = gateEngagement(ctx, engagement.clientId, 'edit_schedules');
  const filePath = resolveEngagementPath(ctx.dataDir, safeClient, engagement.year);
  const current = readEngagementFile(filePath);
  if (current.locked) fail('ENGAGEMENT_LOCKED', 'Engagement ' + current.engagementId + ' is locked');
  const next: Engagement = { ...engagement, clientId: safeClient, locked: false };
  const sha256 = writeEngagement(filePath, next);
  recordEngagementAudit(ctx, {
    clientId: safeClient, action: 'ENGAGEMENT_SAVED', sha256, detail: 'Saved engagement ' + next.engagementId,
  });
  return next;
}

function lockPriorEngagement(ctx: EngagementAccess, prior: Engagement): Engagement {
  if (prior.locked) return prior;
  const locked: Engagement = { ...prior, locked: true };
  const filePath = resolveEngagementPath(ctx.dataDir, prior.clientId, prior.year);
  const sha256 = writeEngagement(filePath, locked);
  recordEngagementAudit(ctx, {
    clientId: prior.clientId, action: 'ENGAGEMENT_LOCKED', sha256, detail: 'Locked engagement ' + prior.engagementId,
  });
  return locked;
}

/** Roll a prior-year engagement into the next year and lock the prior year. */
export function rolloverEngagement(
  ctx: EngagementAccess,
  clientId: string,
  fromYear: number,
  toYear: number,
): { readonly prior: Engagement; readonly next: Engagement } {
  const safeClient = gateEngagement(ctx, clientId, 'edit_schedules');
  const priorYear = assertYear(fromYear);
  const nextYear = assertYear(toYear);
  if (nextYear !== priorYear + 1) fail('INVALID_INPUT', 'toYear must equal fromYear + 1');
  const priorPath = resolveEngagementPath(ctx.dataDir, safeClient, priorYear);
  const nextPath = resolveEngagementPath(ctx.dataDir, safeClient, nextYear);
  if (existsSync(nextPath)) fail('INVALID_INPUT', 'Engagement ' + safeClient + ' ' + String(nextYear) + ' already exists');
  const prior = lockPriorEngagement(ctx, readEngagementFile(priorPath));
  const next = buildRolledEngagement(prior, nextYear);
  const sha256 = writeEngagement(nextPath, next);
  recordEngagementAudit(ctx, {
    clientId: safeClient, action: 'ENGAGEMENT_ROLLED_OVER', sha256,
    detail: 'Rolled ' + prior.engagementId + ' to ' + next.engagementId,
  });
  return { prior, next };
}
