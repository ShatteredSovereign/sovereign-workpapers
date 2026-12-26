/**
 * Bridges Custom Workpaper Sheet =TIE() cells and tieBindings into reconcileTickAndTie.
 * Adds bidirectional schedule-to-lead-sheet validation and BROKEN_XREF detection.
 */
import { assertClientAclAllowed, assertWorkpapersActionAllowed } from '../../module-contract/index.ts';
import { getClientBooks } from '../store.ts';
import { reconcileTickAndTie, type SubScheduleRow, type TickAndTieSummary } from '../tick-and-tie.ts';
import { fixed8ToCents } from './formula/fixed-point.ts';
import { evaluateWorkbook } from './formula/graph.ts';
import { buildSheetDataContext } from './formula/sovereign-tb.ts';
import { assertSafeSheetId } from './limits.ts';
import { loadSheetIndex, readSheetFromDisk, resolveSheetFilePath, resolveSheetsDir } from './store-paths.ts';
import type { SheetAccess } from '../store.ts';
import type { CustomSheet, EvaluatedWorkbook } from './types.ts';
import { detectBrokenXrefs, type BrokenXref } from './xref-detect.ts';

export { assertNoBrokenXrefs, detectBrokenXrefs, type BrokenXref } from './xref-detect.ts';

/** Bidirectional schedule-to-lead-sheet tie-out plus broken cross-references. */
export interface BidirectionalTieOut {
  readonly scheduleToLead: TickAndTieSummary;
  readonly leadToSchedule: TickAndTieSummary;
  readonly brokenXrefs: readonly BrokenXref[];
}

function appendManualBindings(
  sheet: CustomSheet,
  evalRes: EvaluatedWorkbook,
  seen: ReadonlySet<string>,
  rows: SubScheduleRow[],
): void {
  for (const b of sheet.tieBindings) {
    if (seen.has(sheet.wpRef + '!' + b.cell)) continue;
    const val = evalRes.values.get(b.cell);
    if (val?.k !== 'num') continue;
    rows.push({
      accountCode: b.accountCode,
      description: sheet.wpRef + ' ' + b.cell + ' ' + sheet.title,
      amountCents: fixed8ToCents(val.v),
      sourceErp: 'SOVEREIGN_CUSTOM_SHEET',
      category: b.category ?? 'GENERAL',
    });
  }
}

function collectClientTieRows(
  sheets: readonly CustomSheet[],
  dataCtx: ReturnType<typeof buildSheetDataContext>,
): SubScheduleRow[] {
  const firstRef = sheets[0]?.wpRef;
  if (firstRef === undefined) return [];
  const firstEval = evaluateWorkbook(sheets, firstRef, dataCtx);
  const rows: SubScheduleRow[] = [];
  const seen = new Set<string>();
  for (const tie of firstEval.ties) {
    seen.add(tie.wpRef + '!' + tie.cell);
    rows.push({
      accountCode: tie.accountCode,
      description: tie.wpRef + ' ' + tie.cell + ' ' + tie.sheetTitle,
      amountCents: tie.amountCents,
      sourceErp: 'SOVEREIGN_CUSTOM_SHEET',
      category: tie.category,
    });
  }
  for (const sheet of sheets) {
    const evalRes = sheet.wpRef === firstRef ? firstEval : evaluateWorkbook(sheets, sheet.wpRef, dataCtx);
    appendManualBindings(sheet, evalRes, seen, rows);
  }
  return rows;
}

function loadClientSheets(ctx: SheetAccess, safeClient: string): CustomSheet[] {
  const entries = loadSheetIndex(resolveSheetsDir(ctx.dataDir, safeClient));
  return entries.map((e) => readSheetFromDisk(resolveSheetFilePath(ctx.dataDir, safeClient, e.wpRef)).sheet);
}

function leadSheetRows(
  trialBalance: readonly { accountCode: string; accountName: string; balanceCents: number }[],
  schedule: TickAndTieSummary,
): SubScheduleRow[] {
  const byCode = new Map(schedule.lines.map((l) => [l.accountCode, l]));
  return trialBalance.map((acc) => ({
    accountCode: acc.accountCode,
    description: 'Lead ' + acc.accountName,
    amountCents: byCode.get(acc.accountCode)?.subScheduleTotalCents ?? 0,
    sourceErp: 'LEAD_SHEET',
    category: 'GENERAL' as const,
  }));
}

/** Reconcile all =TIE() formulas and manual tieBindings for a client against its ClientBooks TB. */
export function reconcileClientCustomSheets(
  ctx: SheetAccess,
  clientId: string,
  materialityOverrideCents?: number,
): TickAndTieSummary {
  assertWorkpapersActionAllowed(ctx.seat.role, 'run_tie_out');
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  const books = getClientBooks(ctx.store, safeClient);
  const sheets = loadClientSheets(ctx, safeClient);
  const rows = collectClientTieRows(sheets, buildSheetDataContext(books));
  return reconcileTickAndTie(rows, books?.trialBalance ?? [], materialityOverrideCents ?? books?.materialityCents ?? 0);
}

/** Bidirectional schedule-to-lead and lead-to-schedule tie-out with BROKEN_XREF detection. */
export function reconcileBidirectionalTieOut(
  ctx: SheetAccess,
  clientId: string,
  materialityOverrideCents?: number,
): BidirectionalTieOut {
  const scheduleToLead = reconcileClientCustomSheets(ctx, clientId, materialityOverrideCents);
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  const books = getClientBooks(ctx.store, safeClient);
  const tb = books?.trialBalance ?? [];
  const sheets = loadClientSheets(ctx, safeClient);
  const tbCodes = new Set(tb.map((a) => a.accountCode));
  const brokenXrefs = detectBrokenXrefs(sheets, tbCodes, buildSheetDataContext(books));
  const leadToSchedule = reconcileTickAndTie(
    leadSheetRows(tb, scheduleToLead),
    tb,
    materialityOverrideCents ?? books?.materialityCents ?? 0,
  );
  return { scheduleToLead, leadToSchedule, brokenXrefs };
}
