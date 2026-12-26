/**
 * Strip prior-year client numbers, amounts, sign-offs, and review notes
 * so rolled-forward workpaper templates start fresh.
 */
import type { CustomSheet, SheetCell, SheetReview } from './sheets/types.ts';

const EMPTY_REVIEW: SheetReview = {
  tickmarks: {},
  notes: [],
  signOffs: {},
  lockedAfterPartnerSignOff: true,
};

function stripCell(cell: SheetCell): SheetCell {
  const copy: Record<string, unknown> = { ...cell };
  delete copy['note'];
  if (cell.kind === 'number') return { ...(copy as SheetCell), input: '', kind: 'blank' };
  return copy as SheetCell;
}

function stripCells(cells: CustomSheet['cells']): Record<string, SheetCell> {
  return Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, stripCell(cell)]));
}

function omitCachedResults(sheet: CustomSheet): CustomSheet {
  const { cachedResults, ...rest } = sheet;
  return cachedResults === undefined ? sheet : rest;
}

/** Clone a custom sheet as a clean next-year template for the same client. */
export function stripSheetForRollover(
  sheet: CustomSheet,
  clientId: string,
  engagementId: string,
  periodEnd: string,
): CustomSheet {
  const rest = omitCachedResults(sheet);
  return {
    ...rest,
    clientId,
    engagementId,
    periodEnd,
    revision: 1,
    cells: stripCells(sheet.cells),
    review: { ...EMPTY_REVIEW },
  };
}

/** True when a sheet still carries prior-year numeric inputs or review state. */
export function sheetHasPriorYearClientState(sheet: CustomSheet): boolean {
  const numeric = Object.values(sheet.cells).some((cell) => cell.kind === 'number' && cell.input !== '');
  const notes = sheet.review.notes.length > 0;
  const ticks = Object.keys(sheet.review.tickmarks).length > 0;
  const signed = Object.keys(sheet.review.signOffs).length > 0;
  return numeric || notes || ticks || signed;
}
