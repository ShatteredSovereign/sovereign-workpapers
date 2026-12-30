/**
 * Convert the first worksheet of a guarded .xlsx workbook into a CSV
 * sub-schedule so Tick-and-Tie can accept Excel files from the UI.
 */
import { fail } from '../core/index.ts';
import { readXlsxWorkbook } from './sheets/io/xlsx-reader.ts';
import type { SheetCell } from './sheets/types.ts';

const MAX_TICK_XLSX_ROWS = 5_000;

function cellText(cell: SheetCell | undefined): string {
  if (cell === undefined) return '';
  return cell.input;
}

function csvEscape(value: string): string {
  if (!/[",\n\r]/.test(value)) return value;
  return '"' + value.replaceAll('"', '""') + '"';
}

function usedRowCount(cells: Readonly<Record<string, SheetCell>>): number {
  let max = 0;
  for (const key of Object.keys(cells)) {
    const match = /^[A-Z]+([1-9][0-9]{0,3})$/.exec(key);
    if (match === null) continue;
    const row = Number(match[1]);
    if (row > max) max = row;
  }
  return max;
}

function sheetToCsv(bytes: Buffer, emptyMessage: string): string {
  const workbook = readXlsxWorkbook(bytes);
  const sheet = workbook.sheets[0];
  if (sheet === undefined) fail('INVALID_INPUT', 'Excel workbook has no worksheets');
  const rowCount = usedRowCount(sheet.cells);
  if (rowCount < 2) fail('INVALID_INPUT', emptyMessage);
  if (rowCount > MAX_TICK_XLSX_ROWS) fail('INVALID_INPUT', 'Excel file exceeds 5000 rows');
  const lines: string[] = [];
  for (let row = 1; row <= rowCount; row++) {
    const cols = ['A', 'B', 'C', 'D', 'E', 'F'].map((col) => csvEscape(cellText(sheet.cells[col + String(row)])));
    if (cols.every((value) => value === '')) continue;
    lines.push(cols.join(','));
  }
  if (lines.length < 2) fail('INVALID_INPUT', emptyMessage);
  return lines.join('\n');
}

/** Convert an .xlsx supporting schedule into CSV text for tick-and-tie ingest. */
export function xlsxBytesToTickCsv(bytes: Buffer): string {
  return sheetToCsv(bytes, 'Excel schedule needs a header row and at least one data row');
}

/** Convert an .xlsx trial balance into CSV text for Trial Balance import. */
export function xlsxBytesToTbCsv(bytes: Buffer): string {
  return sheetToCsv(bytes, 'Excel trial balance needs a header row and at least one account row');
}
