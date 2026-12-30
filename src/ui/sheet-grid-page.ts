/**
 * Dedicated Flagship Loopback Grid HTML shell for GET /sheets/:clientId/:wpRef (WP-CS-05).
 */
import { WORKPAPERS_CSS, escapeHtml, renderSovereignCrownSvg } from './brand.ts';
import type { SeatPermissions, SheetApiPayload } from './sheet-api-helpers.ts';

const GRID_CROWN_SIZE = 30;

const GRID_CSS = [
  '.formula-bar{display:flex;gap:8px;align-items:center;margin-bottom:12px;min-width:0}',
  '.formula-ref{min-width:58px;flex:0 0 auto;text-align:center;font-weight:700;padding:7px 10px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--accent)}',
  '#formula-input{flex:1 1 auto;min-width:0;padding:7px 10px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font-family:ui-monospace,monospace;font-size:13px}',
  '#sheet-status{flex:0 0 auto;white-space:nowrap;min-width:6.75rem;text-align:right}',
  '@media (max-width:760px){.formula-bar{flex-wrap:wrap}#sheet-status{flex:1 0 100%;text-align:left}}',
  '.grid-wrap{overflow:auto;max-height:62vh;border:1px solid var(--border);border-radius:8px;background:var(--surface)}',
  'table#sheet-grid{border-collapse:collapse;width:auto;min-width:100%}',
  'table#sheet-grid th,table#sheet-grid td{border:1px solid var(--border);padding:5px 8px;min-width:96px;height:28px;font-size:13px;white-space:nowrap;position:relative}',
  'table#sheet-grid th{background:var(--bg);color:var(--accent);min-width:42px;text-align:center;position:sticky;top:0;z-index:1}',
  'table#sheet-grid td.num{text-align:right;font-variant-numeric:tabular-nums}',
  'table#sheet-grid td.selected{outline:2px solid var(--accent);outline-offset:-2px}',
  'table#sheet-grid td.bold{font-weight:700}table#sheet-grid td.b-single{border-bottom:2px solid var(--accent)}table#sheet-grid td.b-double{border-bottom:4px double var(--accent)}',
  '.tick-pill{font-size:10px;background:var(--ok);color:#0B0B10;border-radius:3px;padding:0 3px;margin-left:4px;font-weight:700}',
  '.note-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--accent);margin-left:4px;vertical-align:super}',
  '.badge{padding:4px 9px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid var(--border)}',
  '.badge.locked{border-color:var(--err);color:var(--err)}.badge.open{border-color:var(--ok);color:var(--ok)}',
  '.ctx-menu{display:none;position:fixed;z-index:50;background:var(--surface);border:1px solid var(--accent);border-radius:8px;padding:6px;min-width:210px;box-shadow:0 10px 25px rgba(0,0,0,.45)}',
  '.ctx-menu button{display:block;width:100%;text-align:left;border:none;background:transparent;padding:6px 10px;border-radius:4px;font-size:12px}',
  '.ctx-menu button:hover:not(:disabled){background:var(--border)}.ctx-menu button:disabled{opacity:.45;cursor:not-allowed}',
  '.tooltip{display:none;position:fixed;z-index:60;background:var(--bg);color:var(--text);border:1px solid var(--accent);border-radius:6px;padding:6px 10px;font-size:12px;pointer-events:none;max-width:360px}',
  '.drawer{display:none;position:fixed;right:16px;top:84px;width:340px;max-height:70vh;overflow:auto;background:var(--surface);border:1px solid var(--accent);border-radius:8px;padding:14px;z-index:40}',
  '.drawer.open{display:block}.drill-line{font-size:12px;padding:4px 0;border-bottom:1px solid var(--border);font-family:ui-monospace,monospace}',
  '.note-item{font-size:12px;padding:6px 0;border-bottom:1px solid var(--border)}',
].join('');

/** Safely serialize JSON for inline <script type="application/json"> (prevents </script> XSS). */
export function escapeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function renderContextMenu(perms: SeatPermissions): string {
  const dis = (allowed: boolean): string => (allowed ? '' : ' disabled title="Not permitted for this role"');
  return [
    '<div id="cell-context-menu" class="ctx-menu" role="menu">',
    '<button type="button" data-action="drill">Drill Down (Double-Click)</button>',
    '<button type="button" data-action="tick-preparer"' + dis(perms.canTickPreparer) + '>Tick: Preparer</button>',
    '<button type="button" data-action="tick-reviewer"' + dis(perms.canTickReviewer) + '>Tick: Reviewer</button>',
    '<button type="button" data-action="tick-partner"' + dis(perms.canTickPartner) + '>Tick: Partner</button>',
    '<button type="button" data-action="note"' + dis(perms.canEdit) + '>Add Review Note...</button>',
    '<button type="button" data-action="tie"' + dis(perms.canEdit) + '>Tie to TB Account (=TIE)...</button>',
    '<button type="button" data-action="copy-formula">Copy Formula / Input</button>',
    '<button type="button" data-action="copy-citation">Copy Workpaper Citation</button>',
    '<button type="button" data-action="fmt-currency"' + dis(perms.canEdit) + '>Format: Currency</button>',
    '<button type="button" data-action="fmt-percent"' + dis(perms.canEdit) + '>Format: Percent</button>',
    '<button type="button" data-action="fmt-bold"' + dis(perms.canEdit) + '>Toggle Bold</button>',
    '<button type="button" data-action="map-aje"' + dis(perms.canEdit) + '>Map to AJE Line...</button>',
    '<button type="button" data-action="clear"' + dis(perms.canEdit) + '>Clear Cell</button>',
    '</div>',
  ].join('');
}

/** Render the flagship loopback Custom Workpaper Sheet grid HTML page. */
export function renderSheetGridHtml(payload: SheetApiPayload, firmName: string, clientDisplayName = payload.sheet.clientId): string {
  const { sheet, permissions: perms } = payload;
  const base = '/sheets/' + encodeURIComponent(sheet.clientId) + '/' + encodeURIComponent(sheet.wpRef);
  const csvUrl = '/api/clients/' + encodeURIComponent(sheet.clientId) + '/sheets/' + encodeURIComponent(sheet.wpRef) + '/export.csv';
  const partnerDis = perms.canTickPartner ? '' : ' disabled';
  const tplDis = perms.canSaveTemplate ? '' : ' disabled';
  return [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">',
    '<title>' + escapeHtml(sheet.wpRef) + ' — ' + escapeHtml(sheet.title) + '</title>',
    '<style>' + WORKPAPERS_CSS + GRID_CSS + '</style></head><body>',
    '<header><div class="brand">' + renderSovereignCrownSvg(GRID_CROWN_SIZE) + '<div><h1>' + escapeHtml(sheet.wpRef) + ': ' + escapeHtml(sheet.title) + '</h1>',
    '<div class="muted">' + escapeHtml(firmName) + ' · Client: ' + escapeHtml(clientDisplayName) + ' · Period: ' + escapeHtml(sheet.periodEnd) + '</div></div></div>',
    '<div class="toolbar"><span id="lock-badge" class="badge"></span>',
    '<a class="btn" href="/">Dashboard</a>',
    '<button id="btn-show-formulas" type="button">Formulas</button>',
    '<button id="btn-toggle-tooltips" type="button" class="active">Hover Tooltips</button>',
    '<button id="btn-partner-signoff" type="button"' + partnerDis + '>Partner Sign-Off</button>',
    '<button id="btn-unlock" type="button" style="display:none">Unlock Sheet</button>',
    '<button id="btn-save-template" type="button"' + tplDis + '>Save as Firm Template</button>',
    '<a class="btn" href="' + csvUrl + '">Export CSV</a>',
    '<button id="btn-import-xlsx" type="button"' + (perms.canEdit ? '' : ' disabled') + '>Import .xlsx</button>',
    '<input id="xlsx-file-input" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="display:none">',
    '<a class="btn" href="' + csvUrl.replace('/export.csv', '/export.xlsx') + '">Export .xlsx</a>',
    '<button id="btn-export-aje" type="button"' + (perms.canExportAje ? '' : ' disabled title="Requires partner or owner"') + '>Export AJE</button>',
    '<a class="btn primary" href="' + base + '/print">Print / Save PDF</a>',
    '<button id="theme-toggle" type="button">Theme</button></div></header>',
    '<div class="formula-bar"><div id="formula-ref" class="formula-ref">A1</div>',
    '<input id="formula-input" type="text" placeholder="Enter value or formula (e.g. =SUM(B3:B6), =TB(&quot;1410&quot;), =TIE(G8,&quot;1410&quot;))">',
    '<span id="sheet-status" class="muted">Ready</span></div>',
    '<div class="grid-wrap"><table id="sheet-grid"></table></div>',
    '<div class="card" style="margin-top:16px"><h2>Review Notes</h2><div id="notes-list"></div></div>',
    '<aside id="drilldown-drawer" class="drawer"><div style="display:flex;justify-content:space-between;align-items:center"><strong>Cell Lineage</strong><button id="btn-close-drilldown" type="button">Close</button></div><div id="drilldown-body"></div></aside>',
    renderContextMenu(perms),
    '<div id="cell-tooltip" class="tooltip"></div>',
    '<script id="sheet-bootstrap" type="application/json">' + escapeJsonForScript(payload) + '</script>',
    '<script src="/sheets/grid.js"></script></body></html>',
  ].join('');
}
