/**
 * 3-tier review tickmarks, review notes, sign-off, unlock, and firm-template HTTP handlers.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fail, stripBidiAndControl } from '../core/index.ts';
import {
  applyCellTickmark,
  applyClearReviewNote,
  applyReviewNote,
  applySheetSignOff,
  applySheetUnlock,
  assertSheetUnlocked,
  loadSheet,
  parseLocalCellRef,
  saveFirmTemplate,
  saveSheet,
  type CustomSheet,
} from '../domain/sheets/index.ts';
import { assertReviewTierAllowed, type ReviewTier } from '../module-contract/index.ts';
import { readJsonRequestBody } from './csrf.ts';
import {
  buildSheetPayload,
  requireBodyString,
  requireExpectedRevision,
  sendJsonResponse,
  type SheetRouteTarget,
} from './sheet-api-helpers.ts';

const HTTP_OK = 200;
const VALID_TIERS = new Set<ReviewTier>(['preparer', 'reviewer', 'partner']);

function requireTier(body: Readonly<Record<string, unknown>>): ReviewTier {
  const raw = body['tier'];
  if (typeof raw !== 'string' || !VALID_TIERS.has(raw as ReviewTier)) {
    fail('INVALID_INPUT', 'tier must be preparer, reviewer, or partner');
  }
  return raw as ReviewTier;
}

function removeTierTickmark(sheet: CustomSheet, cellKey: string, tier: ReviewTier): CustomSheet {
  assertSheetUnlocked(sheet);
  const map = new Map(Object.entries(sheet.review.tickmarks));
  const filtered = (map.get(cellKey) ?? []).filter((t) => t.tier !== tier);
  if (filtered.length === 0) map.delete(cellKey);
  else map.set(cellKey, filtered);
  return { ...sheet, review: { ...sheet.review, tickmarks: Object.fromEntries(map) } };
}

/** POST /api/clients/:clientId/sheets/:wpRef/tickmarks — set or remove 3-tier tickmark. */
export async function handleTickmark(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const cell = requireBodyString(body, 'cell').toUpperCase();
  if (parseLocalCellRef(cell) === null) fail('INVALID_INPUT', 'Invalid cell reference');
  const tier = requireTier(body);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  let updated: CustomSheet;
  if (body['remove'] === true) {
    assertReviewTierAllowed(target.ctx.seat.role, tier);
    updated = removeTierTickmark(loaded.sheet, cell, tier);
  } else {
    const symbol = typeof body['symbol'] === 'string' ? stripBidiAndControl(body['symbol']).slice(0, 8) : undefined;
    updated = applyCellTickmark(loaded.sheet, target.ctx.seat, { cell, tier, ...(symbol ? { symbol } : {}) });
  }
  saveSheet(target.ctx, target.clientId, updated, { expectedRevision, auditAction: 'SHEET_TICKMARK' });
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

/** POST /api/clients/:clientId/sheets/:wpRef/notes — add a cell review note. */
export async function handleAddNote(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const cell = requireBodyString(body, 'cell').toUpperCase();
  if (parseLocalCellRef(cell) === null) fail('INVALID_INPUT', 'Invalid cell reference');
  const text = requireBodyString(body, 'text');
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const updated = applyReviewNote(loaded.sheet, target.ctx.seat, { cell, text });
  saveSheet(target.ctx, target.clientId, updated, { expectedRevision, auditAction: 'SHEET_NOTE_ADDED' });
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

/** POST /api/clients/:clientId/sheets/:wpRef/notes/:noteId/clear — clear a review note. */
export async function handleClearNote(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const updated = applyClearReviewNote(loaded.sheet, target.ctx.seat, target.noteId ?? '');
  saveSheet(target.ctx, target.clientId, updated, { expectedRevision, auditAction: 'SHEET_NOTE_CLEARED' });
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

/** POST /api/clients/:clientId/sheets/:wpRef/signoff — record tier sign-off (partner locks sheet). */
export async function handleSignOff(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const tier = requireTier(body);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const updated = applySheetSignOff(loaded.sheet, target.ctx.seat, { tier, sheetSha256: loaded.sha256 });
  saveSheet(target.ctx, target.clientId, updated, {
    expectedRevision,
    allowLockedReviewMutation: tier === 'partner',
    auditAction: 'SHEET_SIGNOFF',
  });
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

/** POST /api/clients/:clientId/sheets/:wpRef/unlock — unlock partner-signed sheet. */
export async function handleUnlock(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const expectedRevision = requireExpectedRevision(body);
  const loaded = loadSheet(target.ctx, target.clientId, target.wpRef);
  const updated = applySheetUnlock(loaded.sheet, target.ctx.seat);
  saveSheet(target.ctx, target.clientId, updated, {
    expectedRevision,
    allowLockedReviewMutation: true,
    auditAction: 'SHEET_UNLOCKED',
  });
  sendJsonResponse(res, HTTP_OK, buildSheetPayload(target.ctx, target.clientId, target.wpRef));
}

/** POST /api/clients/:clientId/sheets/:wpRef/save-template — export as Firm Template (D3). */
export async function handleSaveTemplate(
  req: IncomingMessage,
  res: ServerResponse,
  target: SheetRouteTarget,
): Promise<void> {
  const body = await readJsonRequestBody(req);
  const templateId = requireBodyString(body, 'templateId');
  const saved = saveFirmTemplate(target.ctx, target.clientId, target.wpRef, templateId);
  sendJsonResponse(res, HTTP_OK, { template: saved.template, filePath: saved.filePath });
}
