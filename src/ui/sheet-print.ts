/**
 * One-click Print / Save PDF workpaper renderer (@media print clean paper stylesheet).
 */
import {
  colIndexToLetters,
  formatCellKey,
  parseLocalCellRef,
  type CachedValue,
  type CustomSheet,
  type EvaluatedWorkbook,
  type ReviewNote,
  type SheetCell,
  type SignOff,
} from '../domain/sheets/index.ts';
import type { ReviewTier } from '../module-contract/index.ts';
import { escapeHtml } from './brand.ts';

const PRINT_CSS = [
  '*{box-sizing:border-box}body{font-family:ui-sans-serif,system-ui,sans-serif;color:#111827;background:#fff;margin:0;padding:24px;line-height:1.4}',
  '.no-print{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid #d1d5db}',
  '.btn{background:#111827;color:#fff;border:1px solid #111827;border-radius:6px;padding:7px 14px;font-size:13px;cursor:pointer;text-decoration:none}',
  '.btn.secondary{background:#fff;color:#111827}',
  '.wp-header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111827;padding-bottom:12px;margin-bottom:14px;gap:16px}',
  '.wp-ref{font-size:18px;font-weight:700;letter-spacing:.03em;border:2px solid #111827;padding:4px 10px}',
  '.meta{font-size:12px;color:#374151}.signoffs{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0 18px}',
  '.signoff-box{border:1px solid #9ca3af;border-radius:4px;padding:8px 10px;font-size:12px}',
  '.signoff-box strong{display:block;font-size:11px;text-transform:uppercase;color:#4b5563;margin-bottom:4px}',
  'table.grid{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:18px}',
  'table.grid th,table.grid td{border:1px solid #d1d5db;padding:5px 7px;vertical-align:top}',
  'table.grid th{background:#f3f4f6;font-weight:600;text-align:center}',
  'td.num{text-align:right;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1}',
  'td.bold{font-weight:700}td.err{color:#b91c1c;font-weight:700}',
  'td.b-single{border-bottom:1.5px solid #111827}td.b-double{border-bottom:3px double #111827}',
  '.ticks{font-size:10px;color:#047857;margin-left:4px;font-weight:700}',
  '.notes{margin-top:16px;page-break-inside:avoid}.notes h2{font-size:14px;margin:0 0 8px;border-bottom:1px solid #9ca3af;padding-bottom:4px}',
  '.note-row{font-size:12px;padding:5px 0;border-bottom:1px solid #e5e7eb}',
  '@media print{.no-print{display:none!important}body{padding:0}@page{margin:0.5in}}',
].join('');

const BORDER_CLASS: ReadonlyMap<string, string> = new Map([
  ['single', 'b-single'],
  ['double', 'b-double'],
]);

function measurePrintBounds(sheet: CustomSheet): { maxRow: number; maxCol: number } {
  let maxRow = 1;
  let maxCol = 1;
  for (const key of Object.keys(sheet.cells)) {
    const ref = parseLocalCellRef(key);
    if (ref === null) continue;
    maxRow = Math.max(maxRow, ref.row);
    maxCol = Math.max(maxCol, ref.col);
  }
  return { maxRow, maxCol };
}

function formatCurrencyDisplay(num: number, decimals: number): string {
  const abs = Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const prefix = num < 0 ? '($' : '$';
  const suffix = num < 0 ? ')' : '';
  return prefix + abs + suffix;
}

function resolveDecimals(cell: SheetCell, fallback: number): number {
  return typeof cell.decimals === 'number' ? cell.decimals : fallback;
}

function formatNumericDisplay(raw: string, cell: SheetCell | undefined): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || cell === undefined) return raw;
  if (cell.format === 'percent') return (num * 100).toFixed(resolveDecimals(cell, 1)) + '%';
  if (cell.format === 'currency') return formatCurrencyDisplay(num, resolveDecimals(cell, 2));
  if (cell.format === 'number' || typeof cell.decimals === 'number') {
    const dec = resolveDecimals(cell, 2);
    return num.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  return raw;
}

function formatDisplayCell(cell: SheetCell | undefined, cached: CachedValue | undefined): string {
  if (cached !== undefined) {
    if (cached.t === 'n') return formatNumericDisplay(cached.v, cell);
    return cached.v;
  }
  return cell?.input ?? '';
}

function renderSignOffBox(tier: ReviewTier, signOff: SignOff | undefined): string {
  const label = tier.charAt(0).toUpperCase() + tier.slice(1);
  if (signOff === undefined) {
    return '<div class="signoff-box"><strong>' + label + ' Sign-Off</strong><span>Pending</span></div>';
  }
  return (
    '<div class="signoff-box"><strong>' + label + ' Sign-Off</strong>' +
    '<div>' + escapeHtml(signOff.seatId) + ' (' + escapeHtml(signOff.role) + ')</div>' +
    '<div class="meta">' + escapeHtml(signOff.atUtc) + '</div></div>'
  );
}

function appendStyleClasses(cls: string[], cell: SheetCell | undefined): void {
  if (cell === undefined) return;
  if (cell.align === 'right' && !cls.includes('num')) cls.push('num');
  if (cell.bold === true) cls.push('bold');
  const border = cell.borderBottom !== undefined ? BORDER_CLASS.get(cell.borderBottom) : undefined;
  if (border !== undefined) cls.push(border);
}

function buildCellClasses(cell: SheetCell | undefined, cached: CachedValue | undefined): string {
  const cls: string[] = [];
  if (cached !== undefined && cached.t === 'n') cls.push('num');
  if (cached !== undefined && cached.t === 'e') cls.push('err');
  appendStyleClasses(cls, cell);
  return cls.length > 0 ? ' class="' + cls.join(' ') + '"' : '';
}

function renderTickBadges(sheet: CustomSheet, key: string): string {
  const ticks = sheet.review.tickmarks[key];
  if (ticks === undefined || ticks.length === 0) return '';
  const labels = ticks.map((t) => escapeHtml(t.symbol ?? t.tier.charAt(0).toUpperCase())).join(' ');
  return '<span class="ticks">[' + labels + ']</span>';
}

function renderGridTable(sheet: CustomSheet, evaluated: EvaluatedWorkbook): string {
  const { maxRow, maxCol } = measurePrintBounds(sheet);
  const colHeaders = Array.from({ length: maxCol }, (_, i) => '<th>' + colIndexToLetters(i + 1) + '</th>').join('');
  const bodyRows: string[] = [];
  for (let r = 1; r <= maxRow; r++) {
    const tds: string[] = ['<th>' + String(r) + '</th>'];
    for (let c = 1; c <= maxCol; c++) {
      const key = formatCellKey(r, c);
      const cell = sheet.cells[key];
      const cached = evaluated.cachedResults[key];
      const display = escapeHtml(formatDisplayCell(cell, cached));
      tds.push('<td' + buildCellClasses(cell, cached) + '>' + display + renderTickBadges(sheet, key) + '</td>');
    }
    bodyRows.push('<tr>' + tds.join('') + '</tr>');
  }
  return '<table class="grid"><thead><tr><th>#</th>' + colHeaders + '</tr></thead><tbody>' + bodyRows.join('') + '</tbody></table>';
}

function renderNotesAppendix(notes: readonly ReviewNote[]): string {
  if (notes.length === 0) return '';
  const items = notes
    .map(
      (n) =>
        '<div class="note-row"><strong>' + escapeHtml(n.cell) + '</strong> [' + escapeHtml(n.status.toUpperCase()) + '] — ' +
        escapeHtml(n.text) + ' <span class="meta">(' + escapeHtml(n.authorSeatId) + ', ' + escapeHtml(n.atUtc) + ')</span></div>',
    )
    .join('');
  return '<section class="notes"><h2>Review Notes Appendix</h2>' + items + '</section>';
}

/** Header fields for the print / Save PDF workpaper view. */
export interface SheetPrintView {
  readonly firmName: string;
  readonly sha256: string;
  readonly clientDisplayName: string;
}

/** Render a clean, pre-collated print-ready HTML workpaper with one-click Print / Save PDF. */
export function renderSheetPrintHtml(
  sheet: CustomSheet,
  evaluated: EvaluatedWorkbook,
  view: SheetPrintView,
): string {
  const tiers: readonly ReviewTier[] = ['preparer', 'reviewer', 'partner'];
  const signOffHtml = tiers.map((t) => renderSignOffBox(t, sheet.review.signOffs[t])).join('');
  const backUrl = '/sheets/' + encodeURIComponent(sheet.clientId) + '/' + encodeURIComponent(sheet.wpRef);
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<title>' + escapeHtml(sheet.wpRef) + ' — ' + escapeHtml(sheet.title) + '</title>',
    '<style>' + PRINT_CSS + '</style></head><body>',
    '<div class="no-print"><a class="btn secondary" href="' + backUrl + '">Back to Sheet</a>',
    '<button class="btn" type="button" onclick="window.print()">Print / Save PDF</button></div>',
    '<div class="wp-header"><div><h1 style="margin:0 0 4px;font-size:20px">' + escapeHtml(sheet.title) + '</h1>',
    '<div class="meta">' + escapeHtml(view.firmName) + ' · Client: <strong>' + escapeHtml(view.clientDisplayName) + '</strong> · Period End: <strong>' + escapeHtml(sheet.periodEnd) + '</strong></div>',
    '<div class="meta">Rev ' + String(sheet.revision) + ' · SHA-256: ' + escapeHtml(view.sha256.slice(0, 16)) + '</div></div>',
    '<div class="wp-ref">' + escapeHtml(sheet.wpRef) + '</div></div>',
    '<div class="signoffs">' + signOffHtml + '</div>',
    renderGridTable(sheet, evaluated),
    renderNotesAppendix(sheet.review.notes),
    '</body></html>',
  ].join('');
}
