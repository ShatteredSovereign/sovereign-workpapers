/**
 * Clean-number / opt-in-formula CSV/TSV export (Decision D3, FM-016).
 */
import { neutralizeCsvCell } from '../../../core/index.ts';
import { formatCellKey, parseLocalCellRef } from '../formula/refs.ts';
import type {
  CachedValue,
  CsvExportOptions,
  CustomSheet,
  EvaluatedWorkbook,
  SheetCell,
} from '../types.ts';
import { importDelimitedToCells, parseRawDelimited } from './csv-parse.ts';

export { importDelimitedToCells, parseRawDelimited };

const PURE_NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

function quoteDelimited(val: string, delim: string): string {
  if (val.includes(delim) || val.includes('"') || val.includes('\n') || val.includes('\r')) {
    return '"' + val.replaceAll('"', '""') + '"';
  }
  return val;
}

function formatFormulaExport(input: string, opts: CsvExportOptions, delim: string): string {
  const out = opts.unsafeKeepFormulas ? input : neutralizeCsvCell(input);
  return quoteDelimited(out, delim);
}

function formatCachedValue(cached: CachedValue, delim: string): string {
  if (cached.t === 'n' && PURE_NUMBER_RE.test(cached.v)) return cached.v;
  if (cached.t === 'b') return cached.v;
  return quoteDelimited(neutralizeCsvCell(cached.v), delim);
}

function formatExportCell(
  cell: SheetCell | undefined,
  cached: CachedValue | undefined,
  opts: CsvExportOptions,
  delim: string,
): string {
  if (opts.formulas === true && cell !== undefined && cell.kind === 'formula') {
    return formatFormulaExport(cell.input, opts, delim);
  }
  if (cached !== undefined) return formatCachedValue(cached, delim);
  if (cell === undefined || cell.input === '') return '';
  return quoteDelimited(neutralizeCsvCell(cell.input), delim);
}

function measureBounds(cells: Readonly<Record<string, SheetCell>>): { maxRow: number; maxCol: number } {
  let maxRow = 0;
  let maxCol = 0;
  for (const key of Object.keys(cells)) {
    const ref = parseLocalCellRef(key);
    if (ref === null) continue;
    maxRow = Math.max(maxRow, ref.row);
    maxCol = Math.max(maxCol, ref.col);
  }
  return { maxRow, maxCol };
}

/** Export a sheet + evaluated results to CSV/TSV (clean numbers, safe text, opt-in formulas). */
export function exportSheetToDelimited(
  sheet: CustomSheet,
  evaluated: EvaluatedWorkbook,
  options: CsvExportOptions = {},
): string {
  const delim = options.delimiter ?? ',';
  const { maxRow, maxCol } = measureBounds(sheet.cells);
  const lines: string[] = [];
  for (let r = 1; r <= maxRow; r++) {
    const cols: string[] = [];
    for (let c = 1; c <= maxCol; c++) {
      const key = formatCellKey(r, c);
      cols.push(formatExportCell(sheet.cells[key], evaluated.cachedResults[key], options, delim));
    }
    lines.push(cols.join(delim));
  }
  return lines.join('\n');
}
