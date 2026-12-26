/**
 * 3-tier CPA workpaper review logic: tickmarks, notes, sign-offs, partner lock,
 * and automatic tickmark clearing when cell inputs change (WP-CS-11).
 */
import { randomUUID } from 'node:crypto';
import { assertNonEmptyText, fail } from '../../core/index.ts';
import {
  assertReviewTierAllowed,
  canPerformReviewAction,
  type ReviewTier,
  type SeatAclContext,
} from '../../module-contract/index.ts';
import { SHEET_LIMITS, assertSafeCellKey } from './limits.ts';
import type {
  CellTickmark,
  CustomSheet,
  ReviewNote,
  SheetCell,
  SheetReview,
} from './types.ts';

const MAX_SYMBOL_LEN = 16;

/** Return true if a sheet is currently locked by partner sign-off. */
export function isSheetLocked(sheet: CustomSheet): boolean {
  return sheet.review.lockedAfterPartnerSignOff && sheet.review.signOffs.partner !== undefined;
}

/** Fail closed with SHEET_LOCKED if the sheet is partner-signed and locked. */
export function assertSheetUnlocked(sheet: CustomSheet): void {
  if (isSheetLocked(sheet)) {
    fail('SHEET_LOCKED', `Sheet "${sheet.wpRef}" is locked after partner sign-off`);
  }
}

/** Clear tickmarks on any cell whose raw input changed (formatting-only edits keep ticks). */
export function clearTicksForEditedCells(
  prevCells: Readonly<Record<string, SheetCell>>,
  nextCells: Readonly<Record<string, SheetCell>>,
  review: SheetReview,
): { readonly review: SheetReview; readonly clearedCells: readonly string[] } {
  const prevMap = new Map(Object.entries(prevCells));
  const nextMap = new Map(Object.entries(nextCells));
  const kept: [string, readonly CellTickmark[]][] = [];
  const clearedCells: string[] = [];
  for (const [key, ticks] of Object.entries(review.tickmarks)) {
    const prevInput = prevMap.get(key)?.input ?? '';
    const nextInput = nextMap.get(key)?.input ?? '';
    if (prevInput !== nextInput) {
      clearedCells.push(key);
    } else {
      kept.push([key, ticks]);
    }
  }
  if (clearedCells.length === 0) return { review, clearedCells };
  return { review: { ...review, tickmarks: Object.fromEntries(kept) }, clearedCells };
}

function cellInputsChanged(
  prevCells: Readonly<Record<string, SheetCell>>,
  nextCells: Readonly<Record<string, SheetCell>>,
): boolean {
  const keys = new Set([...Object.keys(prevCells), ...Object.keys(nextCells)]);
  for (const key of keys) {
    if ((prevCells[key]?.input ?? '') !== (nextCells[key]?.input ?? '')) return true;
  }
  return false;
}

/** Clear preparer/reviewer sign-offs after a cell edit so stale SHA-256 stamps cannot survive (AU-C 230). */
export function invalidateSignOffsOnCellEdit(
  prevCells: Readonly<Record<string, SheetCell>>,
  nextCells: Readonly<Record<string, SheetCell>>,
  review: SheetReview,
): { readonly review: SheetReview; readonly invalidated: boolean } {
  if (!cellInputsChanged(prevCells, nextCells)) return { review, invalidated: false };
  if (review.signOffs.preparer === undefined && review.signOffs.reviewer === undefined) {
    return { review, invalidated: false };
  }
  const nextSignOffs = { ...review.signOffs };
  delete nextSignOffs.preparer;
  delete nextSignOffs.reviewer;
  return { review: { ...review, signOffs: nextSignOffs }, invalidated: true };
}

function hasOpenReviewNotes(sheet: CustomSheet): boolean {
  return sheet.review.notes.some((n) => n.status === 'open');
}

function assertDistinctSeat(priorSeatId: string, seat: SeatAclContext, label: string): void {
  if (priorSeatId === seat.seatId) {
    fail('SIGNOFF_BLOCKED', 'Segregation of duties: ' + label + ' cannot be the same seat as a prior tier');
  }
}

function assertReviewerReady(sheet: CustomSheet, seat: SeatAclContext): void {
  const preparer = sheet.review.signOffs.preparer;
  if (preparer === undefined) fail('SIGNOFF_BLOCKED', 'Preparer must sign off before reviewer');
  assertDistinctSeat(preparer.seatId, seat, 'reviewer');
}

function assertPartnerReady(sheet: CustomSheet, seat: SeatAclContext): void {
  const preparer = sheet.review.signOffs.preparer;
  const reviewer = sheet.review.signOffs.reviewer;
  if (preparer === undefined) fail('SIGNOFF_BLOCKED', 'Preparer must sign off before partner');
  if (reviewer === undefined) fail('SIGNOFF_BLOCKED', 'Reviewer must sign off before partner');
  assertDistinctSeat(preparer.seatId, seat, 'partner');
  assertDistinctSeat(reviewer.seatId, seat, 'partner');
}

function assertSignOffSequence(sheet: CustomSheet, seat: SeatAclContext, tier: ReviewTier): void {
  if (hasOpenReviewNotes(sheet)) {
    fail('SIGNOFF_BLOCKED', 'Cannot sign off while open review notes remain on ' + sheet.wpRef);
  }
  if (tier === 'reviewer') assertReviewerReady(sheet, seat);
  if (tier === 'partner') assertPartnerReady(sheet, seat);
}

/** Toggle or add a role-gated CPA review tickmark on a cell. */
export function applyCellTickmark(
  sheet: CustomSheet,
  seat: SeatAclContext,
  input: { readonly cell: string; readonly tier: ReviewTier; readonly symbol?: string; readonly atUtc?: string },
): CustomSheet {
  assertSheetUnlocked(sheet);
  assertReviewTierAllowed(seat.role, input.tier);
  const cellKey = assertSafeCellKey(input.cell);
  const existing = sheet.review.tickmarks[cellKey] ?? [];
  const filtered = existing.filter((t) => !(t.tier === input.tier && t.seatId === seat.seatId));
  const nextTick: CellTickmark = {
    tier: input.tier,
    seatId: seat.seatId,
    role: seat.role,
    atUtc: input.atUtc ?? new Date().toISOString(),
    ...(input.symbol !== undefined ? { symbol: assertNonEmptyText(input.symbol, 'symbol', MAX_SYMBOL_LEN) } : {}),
  };
  const nextTicks: Record<string, readonly CellTickmark[]> = {
    ...sheet.review.tickmarks,
    [cellKey]: [...filtered, nextTick],
  };
  return { ...sheet, review: { ...sheet.review, tickmarks: nextTicks } };
}

/** Append a review note to a cell (any editing role). */
export function applyReviewNote(
  sheet: CustomSheet,
  seat: SeatAclContext,
  input: { readonly cell: string; readonly text: string; readonly atUtc?: string },
): CustomSheet {
  assertSheetUnlocked(sheet);
  const cellKey = assertSafeCellKey(input.cell);
  const cleanText = assertNonEmptyText(input.text, 'noteText', SHEET_LIMITS.MAX_NOTE_LEN);
  const note: ReviewNote = {
    noteId: randomUUID(),
    cell: cellKey,
    authorSeatId: seat.seatId,
    authorRole: seat.role,
    atUtc: input.atUtc ?? new Date().toISOString(),
    text: cleanText,
    status: 'open',
  };
  return { ...sheet, review: { ...sheet.review, notes: [...sheet.review.notes, note] } };
}

/** Clear an open review note (reviewer tier or higher). */
export function applyClearReviewNote(
  sheet: CustomSheet,
  seat: SeatAclContext,
  noteId: string,
  atUtc = new Date().toISOString(),
): CustomSheet {
  if (!canPerformReviewAction(seat.role, 'clear_note')) {
    fail('UNAUTHORIZED', `Role "${seat.role}" is not permitted to clear review notes`);
  }
  const found = sheet.review.notes.some((n) => n.noteId === noteId);
  if (!found) fail('NOT_FOUND', `Review note "${noteId}" not found`);
  const nextNotes = sheet.review.notes.map((n) =>
    n.noteId === noteId
      ? { ...n, status: 'cleared' as const, clearedBySeatId: seat.seatId, clearedAtUtc: atUtc }
      : n,
  );
  return { ...sheet, review: { ...sheet.review, notes: nextNotes } };
}

/** Record a tier sign-off stamped with the sheet's SHA-256 hash. */
export function applySheetSignOff(
  sheet: CustomSheet,
  seat: SeatAclContext,
  input: { readonly tier: ReviewTier; readonly sheetSha256: string; readonly atUtc?: string },
): CustomSheet {
  assertReviewTierAllowed(seat.role, input.tier);
  if (input.tier !== 'partner') assertSheetUnlocked(sheet);
  assertSignOffSequence(sheet, seat, input.tier);
  const nextSignOffs = {
    ...sheet.review.signOffs,
    [input.tier]: {
      seatId: seat.seatId,
      role: seat.role,
      atUtc: input.atUtc ?? new Date().toISOString(),
      sheetSha256: input.sheetSha256,
    },
  };
  return { ...sheet, review: { ...sheet.review, signOffs: nextSignOffs } };
}

/** Unlock a partner-signed sheet (partner or owner only). */
export function applySheetUnlock(sheet: CustomSheet, seat: SeatAclContext): CustomSheet {
  if (!canPerformReviewAction(seat.role, 'unlock_sheet')) {
    fail('UNAUTHORIZED', `Role "${seat.role}" is not permitted to unlock a partner-signed sheet`);
  }
  const nextSignOffs = { ...sheet.review.signOffs };
  delete nextSignOffs.partner;
  return { ...sheet, review: { ...sheet.review, signOffs: nextSignOffs } };
}
