/**
 * Worksheet layout metadata: column widths, row heights, merged ranges, feature warnings.
 */
import { colIndexToLetters } from '../formula/refs.ts';
import { SHEET_LIMITS } from '../limits.ts';
import type { ColumnStyle, RowStyle } from '../types.ts';
import { childElements, firstChild, type XmlElement } from './xml-scan.ts';

const PX_PER_WIDTH_UNIT = 7;
const PX_PER_POINT = 96 / 72;
const MAX_MERGED_RANGES = 10_000;

const FEATURE_WARNINGS: ReadonlyMap<string, string> = new Map([
  ['conditionalFormatting', 'Conditional formatting ignored'],
  ['dataValidations', 'Data validation ignored'],
  ['drawing', 'Drawings/charts ignored'],
  ['legacyDrawing', 'Cell comments read only for Sovereign formula lineage'],
  ['tableParts', 'Tables ignored'],
  ['hyperlinks', 'Hyperlinks ignored'],
  ['picture', 'Background picture ignored'],
]);

function isTrueFlag(raw: string | undefined): boolean {
  return raw === '1' || raw === 'true';
}

function positiveNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function isColumnRange(min: number, max: number): boolean {
  return Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 1 && max >= min;
}

function applyColumn(col: XmlElement, columns: Record<string, ColumnStyle>): void {
  const min = Number(col.attrs.get('min') ?? '0');
  const max = Number(col.attrs.get('max') ?? '0');
  if (!isColumnRange(min, max)) return;
  const width = positiveNumber(col.attrs.get('width'));
  const hidden = isTrueFlag(col.attrs.get('hidden'));
  const style: ColumnStyle = {
    ...(width !== null ? { widthPx: Math.round(width * PX_PER_WIDTH_UNIT) } : {}),
    ...(hidden ? { hidden: true } : {}),
  };
  for (let c = min; c <= Math.min(max, SHEET_LIMITS.MAX_COLS); c++) columns[colIndexToLetters(c)] = style;
}

/** Read <cols> widths/hidden flags into ColumnStyle map keyed by column letters. */
export function readColumnStyles(worksheet: XmlElement): Record<string, ColumnStyle> {
  const columns: Record<string, ColumnStyle> = {};
  const cols = firstChild(worksheet, 'cols');
  if (cols === undefined) return columns;
  for (const col of childElements(cols, 'col')) applyColumn(col, columns);
  return columns;
}

function rowStyleOf(row: XmlElement): RowStyle | null {
  const ht = positiveNumber(row.attrs.get('ht'));
  const hidden = isTrueFlag(row.attrs.get('hidden'));
  if (ht === null && !hidden) return null;
  return {
    ...(ht !== null ? { heightPx: Math.round(ht * PX_PER_POINT) } : {}),
    ...(hidden ? { hidden: true } : {}),
  };
}

function isRowIndex(idx: number): boolean {
  const inRange = [Number.isSafeInteger(idx), idx >= 1, idx <= SHEET_LIMITS.MAX_ROWS];
  return inRange.every(Boolean);
}

/** Read <row ht/hidden> into RowStyle map keyed by row number. */
export function readRowStyles(worksheet: XmlElement): Record<string, RowStyle> {
  const rows: Record<string, RowStyle> = {};
  const sheetData = firstChild(worksheet, 'sheetData');
  if (sheetData === undefined) return rows;
  for (const row of childElements(sheetData, 'row')) {
    const idx = Number(row.attrs.get('r') ?? '0');
    const style = rowStyleOf(row);
    if (style !== null && isRowIndex(idx)) rows[String(idx)] = style;
  }
  return rows;
}

/** Read merged cell ranges (preserved as an additive unknown field on the sheet). */
export function readMergedRanges(worksheet: XmlElement): string[] {
  const merged = firstChild(worksheet, 'mergeCells');
  if (merged === undefined) return [];
  return childElements(merged, 'mergeCell')
    .map((m) => m.attrs.get('ref') ?? '')
    .filter((ref) => /^[A-Z]{1,3}[1-9][0-9]{0,3}:[A-Z]{1,3}[1-9][0-9]{0,3}$/.test(ref))
    .slice(0, MAX_MERGED_RANGES);
}

/** Record warnings for unsupported worksheet features present in the XML. */
export function collectFeatureWarnings(worksheet: XmlElement, title: string, warnings: Set<string>): void {
  for (const child of worksheet.children) {
    const warning = FEATURE_WARNINGS.get(child.name);
    if (warning !== undefined) warnings.add(title + ': ' + warning);
  }
}
