/**
 * Bridges Custom Workpaper Sheet =TIE() cells and tieBindings into reconcileTickAndTie.
 */
import { assertClientAclAllowed, assertWorkpapersActionAllowed } from '../../module-contract/index.ts';
import { getClientBooks } from '../store.ts';
import { reconcileTickAndTie, type SubScheduleRow, type TickAndTieSummary } from '../tick-and-tie.ts';
import { fixed8ToCents } from './formula/fixed-point.ts';
import { evaluateWorkbook } from './formula/graph.ts';
import { buildSheetDataContext } from './formula/sovereign-tb.ts';
import { assertSafeSheetId } from './limits.ts';
import { loadSheetIndex, readSheetFromDisk, resolveSheetFilePath, resolveSheetsDir } from './store-paths.ts';
import type { CustomSheet, EvaluatedWorkbook, SheetAccess } from './types.ts';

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
  const entries = loadSheetIndex(resolveSheetsDir(ctx.dataDir, safeClient));
  const sheets = entries.map((e) => readSheetFromDisk(resolveSheetFilePath(ctx.dataDir, safeClient, e.wpRef)).sheet);
  const rows = collectClientTieRows(sheets, buildSheetDataContext(books));
  return reconcileTickAndTie(rows, books?.trialBalance ?? [], materialityOverrideCents ?? books?.materialityCents ?? 0);
}
