/**
 * Shared response helpers, permission flags, and cell input classification for Sheet HTTP API.
 */
import type { ServerResponse } from 'node:http';
import { fail, stripBidiAndControl } from '../core/index.ts';
import { getClientBooks, loadStore, type TrialBalanceAccount } from '../domain/index.ts';
import {
  isSheetLocked,
  loadSheet,
  recalcWorkbook,
  type CachedValue,
  type CellFormat,
  type CustomSheet,
  type ResolvedTie,
  type SheetAccess,
  type SheetCell,
} from '../domain/sheets/index.ts';
import {
  canPerformReviewAction,
  canPerformWorkpapersAction,
  canTickReviewTier,
  type SeatAclContext,
  type WorkpapersRole,
} from '../module-contract/index.ts';
import type { JsonRequestBody } from './csrf.ts';

/** Target context passed to sheet HTTP route handlers (keeps parameter counts <= 3). */
export interface SheetRouteTarget {
  readonly ctx: SheetAccess;
  readonly clientId: string;
  readonly wpRef: string;
  readonly noteId?: string;
}

/** Role-gated permission flags sent to the Grid UI. */
export interface SeatPermissions {
  readonly seatId: string;
  readonly role: WorkpapersRole;
  readonly canEdit: boolean;
  readonly canTickPreparer: boolean;
  readonly canTickReviewer: boolean;
  readonly canTickPartner: boolean;
  readonly canClearNote: boolean;
  readonly canUnlock: boolean;
  readonly canSaveTemplate: boolean;
  readonly canExportAje: boolean;
}

/** Structured sheet API response payload. */
export interface SheetApiPayload {
  readonly sheet: CustomSheet;
  readonly sha256: string;
  readonly locked: boolean;
  readonly evaluated: {
    readonly cachedResults: Readonly<Record<string, CachedValue>>;
    readonly ties: readonly ResolvedTie[];
    readonly incomplete: boolean;
    readonly evalSteps: number;
  };
  readonly tbAccounts: readonly TrialBalanceAccount[];
  readonly permissions: SeatPermissions;
}

/** Partial cell update payload accepted by PATCH /cells. */
export interface CellPatchInput {
  readonly input?: unknown;
  readonly format?: unknown;
  readonly bold?: unknown;
  readonly align?: unknown;
  readonly borderBottom?: unknown;
  readonly decimals?: unknown;
}

const NUMERIC_RE = /^-?\$?[\d,]+(?:\.\d+)?%?$/;
const PAREN_NEG_RE = /^\(\$?[\d,]+(?:\.\d+)?\)$/;
const VALID_FORMATS = new Set<CellFormat>(['general', 'currency', 'number', 'percent', 'text', 'date']);
const VALID_ALIGNS = new Set(['left', 'center', 'right']);
const VALID_BORDERS = new Set(['single', 'double']);

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};

/** Send JSON response with strict security headers. */
export function sendJsonResponse(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/** Send UTF-8 text/HTML/JS/CSV response with strict security headers. */
export function sendTextResponse(
  res: ServerResponse,
  status: number,
  body: string,
  headers: Readonly<Record<string, string>>,
): void {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

/** Construct a SheetAccess context from dataDir and seat. */
export function buildSheetAccess(dataDir: string, seat: SeatAclContext): SheetAccess {
  return { dataDir, seat, store: loadStore(dataDir) };
}

/** Compute role-gated permission flags for the Grid UI. */
export function buildSeatPermissions(seat: SeatAclContext): SeatPermissions {
  return {
    seatId: seat.seatId,
    role: seat.role,
    canEdit: canPerformWorkpapersAction(seat.role, 'edit_schedules'),
    canTickPreparer: canTickReviewTier(seat.role, 'preparer'),
    canTickReviewer: canTickReviewTier(seat.role, 'reviewer'),
    canTickPartner: canTickReviewTier(seat.role, 'partner'),
    canClearNote: canPerformReviewAction(seat.role, 'clear_note'),
    canUnlock: canPerformReviewAction(seat.role, 'unlock_sheet'),
    canSaveTemplate: canPerformReviewAction(seat.role, 'save_firm_template'),
    canExportAje: canPerformWorkpapersAction(seat.role, 'export_aje'),
  };
}

/** Load, recalculate, and package a sheet payload for the HTTP API. */
export function buildSheetPayload(ctx: SheetAccess, clientId: string, wpRef: string): SheetApiPayload {
  const loaded = loadSheet(ctx, clientId, wpRef);
  const evaluated = recalcWorkbook(ctx, clientId, wpRef);
  const books = getClientBooks(ctx.store, clientId);
  return {
    sheet: loaded.sheet,
    sha256: loaded.sha256,
    locked: isSheetLocked(loaded.sheet),
    evaluated: {
      cachedResults: evaluated.cachedResults,
      ties: evaluated.ties,
      incomplete: evaluated.incomplete,
      evalSteps: evaluated.evalSteps,
    },
    tbAccounts: books?.trialBalance ?? [],
    permissions: buildSeatPermissions(ctx.seat),
  };
}

/** Require a finite integer expectedRevision from a request payload. */
export function requireExpectedRevision(body: JsonRequestBody): number {
  const rev = body['expectedRevision'];
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 1) {
    fail('INVALID_INPUT', 'expectedRevision must be a positive integer');
  }
  return rev;
}

/** Require a non-empty string field from a request payload. */
export function requireBodyString(body: JsonRequestBody, field: string): string {
  const val = body[field];
  if (typeof val !== 'string' || val.trim() === '') {
    fail('INVALID_INPUT', field + ' is required');
  }
  return stripBidiAndControl(val.trim());
}

/** Normalize and classify raw cell input string (supports $, commas, parens, %, formulas). */
export function classifyRawCellInput(raw: string): Pick<SheetCell, 'input' | 'kind' | 'format'> {
  const clean = stripBidiAndControl(raw);
  const trimmed = clean.trim();
  if (trimmed === '') return { input: '', kind: 'blank' };
  if (trimmed.startsWith('=')) return { input: trimmed, kind: 'formula' };
  if (PAREN_NEG_RE.test(trimmed)) {
    const inner = trimmed.slice(1, -1).replaceAll('$', '').replaceAll(',', '');
    return { input: '-' + inner, kind: 'number', format: 'currency' };
  }
  if (NUMERIC_RE.test(trimmed)) return normalizeNumericEntry(trimmed);
  return { input: clean, kind: 'text' };
}

function normalizeNumericEntry(trimmed: string): Pick<SheetCell, 'input' | 'kind' | 'format'> {
  const isCurrency = trimmed.includes('$');
  const isPercent = trimmed.endsWith('%');
  const stripped = trimmed.replaceAll('$', '').replaceAll(',', '').replaceAll('%', '');
  if (isPercent) {
    const num = Number(stripped);
    if (Number.isFinite(num)) return { input: String(num / 100), kind: 'number', format: 'percent' };
  }
  return { input: stripped, kind: 'number', ...(isCurrency ? { format: 'currency' } : {}) };
}

function isValidDecimals(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 6;
}

function applyEnumField(base: Record<string, unknown>, key: string, val: unknown, allowed: ReadonlySet<string>): void {
  if (typeof val === 'string' && allowed.has(val)) base[key] = val;
}

function applyCellStylePatch(base: Record<string, unknown>, patch: CellPatchInput): void {
  applyEnumField(base, 'format', patch.format, VALID_FORMATS);
  applyEnumField(base, 'align', patch.align, VALID_ALIGNS);
  applyEnumField(base, 'borderBottom', patch.borderBottom, VALID_BORDERS);
  if (typeof patch.bold === 'boolean') base['bold'] = patch.bold;
  if (isValidDecimals(patch.decimals)) base['decimals'] = patch.decimals;
}

/** Merge a partial cell patch onto an existing SheetCell safely. */
export function mergeCellPatch(existing: SheetCell | undefined, patch: CellPatchInput): SheetCell {
  const base: Record<string, unknown> = existing !== undefined ? { ...existing } : { input: '', kind: 'blank' };
  if (typeof patch.input === 'string') {
    const classified = classifyRawCellInput(patch.input);
    base['input'] = classified.input;
    base['kind'] = classified.kind;
    if (classified.format !== undefined && patch.format === undefined && existing?.format === undefined) {
      base['format'] = classified.format;
    }
  }
  applyCellStylePatch(base, patch);
  return base as SheetCell;
}
