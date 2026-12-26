/**
 * Worksheet XML (<sheetData>) -> Custom Sheet cells, including shared-formula expansion.
 */
import { fail, sanitizeUntrustedText } from '../../../core/index.ts';
import { formatCellKey } from '../formula/refs.ts';
import { SHEET_LIMITS } from '../limits.ts';

const MAX_UNSUPPORTED_LISTED = 500;
import type { CellFormat, SheetCell } from '../types.ts';
import { listFormulaFunctions, parseCellAddress, shiftFormulaRefs } from './formula-shift.ts';
import { formatForStyle } from './xlsx-styles.ts';
import type { ImportStats, RawCell, WorksheetParseContext } from './xlsx-cell-types.ts';
import { valueCell } from './xlsx-value-cells.ts';

export type { ImportStats, WorksheetParseContext } from './xlsx-cell-types.ts';
import { childElements, descendantText, firstChild, type XmlElement } from './xml-scan.ts';

interface SharedMaster {
  readonly formula: string;
  readonly row: number;
  readonly col: number;
}

function reject(message: string): never {
  fail('IMPORT_REJECTED', message);
}

function cleanText(raw: string, stats: ImportStats): string {
  const san = sanitizeUntrustedText(raw);
  stats.strippedInvisibleCount += san.strippedInvisibleCount;
  return san.sanitized;
}

function sharedIndexOf(f: XmlElement | undefined): string | undefined {
  if (f === undefined || f.attrs.get('t') !== 'shared') return undefined;
  return f.attrs.get('si') ?? '';
}

function readRawCell(c: XmlElement, ctx: WorksheetParseContext): RawCell | null {
  const addr = parseCellAddress(c.attrs.get('r') ?? '');
  if (addr === null) {
    ctx.stats.warnings.add('Skipped cell with missing or out-of-range reference');
    return null;
  }
  const f = firstChild(c, 'f');
  const is = firstChild(c, 'is');
  const v = firstChild(c, 'v');
  return {
    key: formatCellKey(addr.row, addr.col),
    row: addr.row,
    col: addr.col,
    type: c.attrs.get('t') ?? 'n',
    format: formatForStyle(ctx.styles, c.attrs.get('s')),
    formula: f === undefined ? undefined : descendantText(f),
    sharedSi: sharedIndexOf(f),
    value: v === undefined ? undefined : descendantText(v),
    inline: is === undefined ? undefined : descendantText(is),
  };
}

function collectSharedMasters(raws: readonly RawCell[]): Map<string, SharedMaster> {
  const masters = new Map<string, SharedMaster>();
  for (const raw of raws) {
    if (raw.sharedSi !== undefined && raw.formula !== undefined && raw.formula !== '') {
      masters.set(raw.sharedSi, { formula: raw.formula, row: raw.row, col: raw.col });
    }
  }
  return masters;
}

function resolveFormula(raw: RawCell, masters: ReadonlyMap<string, SharedMaster>): string | undefined {
  if (raw.sharedSi === undefined) return raw.formula;
  if (raw.formula !== undefined && raw.formula !== '') return raw.formula;
  const master = masters.get(raw.sharedSi);
  if (master === undefined) return reject('Shared formula without master (si=' + raw.sharedSi.slice(0, 12) + ')');
  return shiftFormulaRefs(master.formula, raw.row - master.row, raw.col - master.col);
}

function withFormat(cell: SheetCell, format: CellFormat | undefined): SheetCell {
  return format === undefined ? cell : { ...cell, format };
}

function recordUnsupported(formula: string, raw: RawCell, ctx: WorksheetParseContext): void {
  for (const name of listFormulaFunctions(formula)) {
    if (ctx.knownFunctions.has(name)) continue;
    if (ctx.stats.unsupported.size < MAX_UNSUPPORTED_LISTED) ctx.stats.unsupported.add(ctx.sheetTitle + '!' + raw.key + ' ' + name);
  }
}

function formulaCell(raw: RawCell, body: string, ctx: WorksheetParseContext): SheetCell {
  const input = '=' + body.replace(/^=/, '');
  if (input.length > SHEET_LIMITS.MAX_FORMULA_LEN) reject('Formula in ' + raw.key + ' exceeds length limit');
  ctx.stats.formulaCount += 1;
  recordUnsupported(input, raw, ctx);
  if (raw.value !== undefined) ctx.stats.cachedFromExcel[ctx.sheetTitle + '!' + raw.key] = raw.value.slice(0, 200);
  return withFormat({ input: cleanText(input, ctx.stats), kind: 'formula' }, raw.format);
}


function buildCell(raw: RawCell, masters: ReadonlyMap<string, SharedMaster>, ctx: WorksheetParseContext): SheetCell | null {
  const body = resolveFormula(raw, masters);
  if (body !== undefined && body !== '') return formulaCell(raw, body, ctx);
  return valueCell(raw, ctx);
}

function collectRawCells(sheetData: XmlElement, ctx: WorksheetParseContext): RawCell[] {
  const raws: RawCell[] = [];
  const elements = childElements(sheetData, 'row').flatMap((row) => childElements(row, 'c'));
  for (const c of elements) {
    const raw = readRawCell(c, ctx);
    if (raw !== null) raws.push(raw);
    if (raws.length > SHEET_LIMITS.MAX_NON_BLANK_CELLS) reject('Worksheet exceeds cell limit');
  }
  return raws;
}

/** Convert a worksheet's <sheetData> into a SheetCell map. */
export function parseSheetData(
  worksheet: XmlElement,
  ctx: WorksheetParseContext,
): { cells: Record<string, SheetCell>; maxRow: number; maxCol: number } {
  const sheetData = firstChild(worksheet, 'sheetData');
  const raws = sheetData === undefined ? [] : collectRawCells(sheetData, ctx);
  const masters = collectSharedMasters(raws);
  const cells = new Map<string, SheetCell>();
  let maxRow = 0;
  let maxCol = 0;
  for (const raw of raws) {
    const cell = buildCell(raw, masters, ctx);
    maxRow = Math.max(maxRow, raw.row);
    maxCol = Math.max(maxCol, raw.col);
    if (cell === null || cells.has(raw.key)) continue;
    cells.set(raw.key, cell);
    ctx.stats.cellCount += 1;
  }
  return { cells: Object.fromEntries(cells), maxRow, maxCol };
}
