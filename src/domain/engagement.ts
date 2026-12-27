/**
 * Year-end CPA engagement files: create, lock, and roll forward into the next year
 * while keeping the prior-year engagement immutable.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertInsideRoot,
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
import {
  assertEngagementYear,
  buildNewEngagement,
  buildRolledEngagement,
  resolveCreateTrialBalances,
} from './engagement-build.ts';
import type { LeadSheetMappingInput } from './sheets/lead-sheets.ts';
import type { TrialBalanceAccount } from './tick-types.ts';

/** Client identity carried forward on engagement rollover. */
export interface EngagementClientMetadata {
  readonly displayName: string;
  readonly legalName?: string;
  readonly dbaName?: string;
  readonly ein?: string;
  readonly entityType?: string;
  readonly fiscalYearEnd?: string;
  readonly accountingMethod?: 'cash' | 'accrual' | 'hybrid';
  readonly phone?: string;
  readonly email?: string;
  readonly address?: {
    readonly line1: string;
    readonly city: string;
    readonly state: string;
    readonly postalCode: string;
    readonly line2?: string;
  };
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
  readonly unadjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance: readonly TrialBalanceAccount[];
  readonly openingBalances: readonly TrialBalanceAccount[];
  readonly priorYearComparativeBalances: readonly TrialBalanceAccount[];
  readonly fileId?: string;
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
  readonly unadjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance?: readonly TrialBalanceAccount[];
}

function sha256Text(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function resolveEngagementPath(dataDir: string, clientId: string, year: number): string {
  const safeClient = assertSafeId(clientId, 'clientId');
  const root = ensureSafeDir(dataDir);
  const dir = ensureSafeDir(assertInsideRoot(root, join('clients', safeClient, 'engagements')));
  return assertInsideRoot(dir, String(assertEngagementYear(year)) + '.json');
}

function gateEngagement(ctx: EngagementAccess, clientId: string, action: 'view_workpapers' | 'edit_schedules'): string {
  assertWorkpapersActionAllowed(ctx.seat.role, action);
  const safeClient = assertSafeId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  return safeClient;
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

/** Load one engagement year for an authorized client. */
export function loadEngagement(ctx: EngagementAccess, clientId: string, year: number): Engagement {
  const safeClient = gateEngagement(ctx, clientId, 'view_workpapers');
  return readEngagementFile(resolveEngagementPath(ctx.dataDir, safeClient, year));
}

/** Create a new unlocked engagement year. */
export function createEngagement(ctx: EngagementAccess, input: CreateEngagementInput): Engagement {
  const safeClient = gateEngagement(ctx, input.clientId, 'edit_schedules');
  const year = assertEngagementYear(input.year);
  const filePath = resolveEngagementPath(ctx.dataDir, safeClient, year);
  if (existsSync(filePath)) fail('INVALID_INPUT', 'Engagement ' + safeClient + ' ' + String(year) + ' already exists');
  const engagement = buildNewEngagement(safeClient, input, resolveCreateTrialBalances(input));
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
  const priorYear = assertEngagementYear(fromYear);
  const nextYear = assertEngagementYear(toYear);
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
