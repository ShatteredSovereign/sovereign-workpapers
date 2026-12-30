/**
 * Domain view renderers for the Sovereign Workpapers flagship local Web UI.
 */
import { formatCents, formatFixed8 } from '../core/index.ts';
import {
  computeWipSchedule,
  listAuthorizedClients,
  type WorkpapersStore,
} from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { escapeHtml } from './brand.ts';
import { clientPickerLabel, emptyClientOptionLabel, renderAddClientForm } from './client-register-panel.ts';
import { renderTrialBalanceImportPanel } from './tb-import-panel.ts';
import { renderTickSchedulePanel } from './tick-tie-panel.ts';

export { INTAKE_TRAY_SCRIPT } from './intake-tray-script.ts';
export { TB_IMPORT_SCRIPT } from './tb-import-panel.ts';
export { ADD_CLIENT_SCRIPT } from './client-register-panel.ts';
export { TICK_TIE_SCRIPT } from './tick-tie-panel.ts';

/** Render Construction WIP schedule panel HTML. */
export function renderWipPanel(store: WorkpapersStore, asOfDate: string): string {
  const summary = computeWipSchedule(asOfDate, store.wipJobs);
  const rows =
    summary.jobs.length === 0
      ? '<tr><td colspan="7" class="muted">No construction jobs yet. Import jobs from Sovereign Accounting or add a trial balance spreadsheet.</td></tr>'
      : summary.jobs
          .map(
            (j) =>
              `<tr><td>${escapeHtml(j.workpaperRef)}</td><td>${escapeHtml(j.jobName)}</td>` +
              `<td class="num">${formatCents(j.revisedContractCents)}</td>` +
              `<td class="num">${(j.percentCompleteBps / 100).toFixed(2)}%</td>` +
              `<td class="num">${formatCents(j.earnedRevenueCents)}</td>` +
              `<td class="num">${formatCents(j.underbillingsCents)}</td>` +
              `<td class="num">${formatCents(j.overbillingsCents)}</td></tr>`,
          )
          .join('');
  return (
    '<section id="panel-wip" class="panel active card">' +
    '<h2>Construction WIP &amp; Percentage-of-Completion (ASC 606 / IRC §460)</h2>' +
    '<table><thead><tr><th>Ref</th><th>Job</th><th class="num">Revised Contract</th><th class="num">% Comp</th>' +
    '<th class="num">Earned Rev</th><th class="num">Underbillings</th><th class="num">Overbillings</th></tr></thead>' +
    `<tbody>${rows}</tbody></table></section>`
  );
}

/** Render Oil & Gas DOI decks panel HTML. */
export function renderOilGasPanel(store: WorkpapersStore): string {
  const rows =
    store.doiDecks.length === 0
      ? '<tr><td colspan="4" class="muted">No Oil &amp; Gas DOI decks loaded yet.</td></tr>'
      : store.doiDecks
          .map(
            (d) =>
              `<tr><td>${escapeHtml(d.wellId)}</td><td>${escapeHtml(d.wellName)}</td>` +
              `<td class="num">${formatFixed8(d.totalWiFixed8)}</td>` +
              `<td class="num">${formatFixed8(d.totalRevenueInterestFixed8)}</td></tr>`,
          )
          .join('');
  return (
    '<section id="panel-oilgas" class="panel card">' +
    '<h2>Oil &amp; Gas Producer &amp; Working-Interest Schedules (DOI / LOS / JIB / Depletion)</h2>' +
    '<table><thead><tr><th>Well ID</th><th>Well Name</th><th class="num">Total WI</th><th class="num">Total NRI+RI+ORRI</th></tr></thead>' +
    `<tbody>${rows}</tbody></table></section>`
  );
}

/** Render ERP-Agnostic Tick-and-Tie panel HTML. */
export function renderTickTiePanel(store: WorkpapersStore, seat: SeatAclContext): string {
  return (
    '<section id="panel-ticktie" class="panel card">' +
    '<h2>Reconcile Control Accounts from Any Accounting System</h2>' +
    renderTrialBalanceImportPanel(store, seat) +
    renderTickSchedulePanel() +
    '</section>'
  );
}

/** Render Encrypted Client Document Drops panel HTML. */
export function renderDropsPanel(store: WorkpapersStore): string {
  const rows =
    store.dropRequests.length === 0
      ? '<tr><td colspan="4" class="muted">No encrypted drop requests created yet.</td></tr>'
      : store.dropRequests
          .map(
            (d) =>
              `<tr><td>${escapeHtml(d.dropId)}</td><td>${escapeHtml(d.clientId)}</td>` +
              `<td>${escapeHtml(d.title)}</td><td class="num">${escapeHtml(d.expiresAtUtc)}</td></tr>`,
          )
          .join('');
  return (
    '<section id="panel-drops" class="panel card">' +
    '<h2>Zero-SaaS AES-256-GCM Encrypted Client Document Drops</h2>' +
    '<table><thead><tr><th>Drop ID</th><th>Client</th><th>Title</th><th class="num">Expires (UTC)</th></tr></thead>' +
    `<tbody>${rows}</tbody></table></section>`
  );
}

/** Render ACL-filtered Global Intake Tray & Drag-and-Drop routing panel HTML. */
export function renderIntakePanel(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  const options =
    authorized.length === 0
      ? '<option value="">' + emptyClientOptionLabel(seat) + '</option>'
      : authorized
          .map((c, index) => `<option value="${escapeHtml(c.clientId)}"${index === 0 ? ' selected' : ''}>${escapeHtml(clientPickerLabel(c.displayName))}</option>`)
          .join('');
  const filedRows =
    store.intakeFiles.filter((f) => authorized.some((c) => c.clientId === f.clientId))
      .map(
        (f) =>
          `<tr><td>${escapeHtml(f.fileName)}</td><td>${escapeHtml(f.subfolder)}</td>` +
          `<td class="num">${escapeHtml(f.routedAtUtc)}</td><td>${escapeHtml(f.clientId)}</td>` +
          `<td>${escapeHtml(f.relativePath)}</td></tr>`,
      )
      .join('') || '<tr><td colspan="5" class="muted">No client files have been imported yet.</td></tr>';
  return [
    '<section id="panel-intake" class="panel card">',
    '<h2>Client Document Intake and Drag-and-Drop Filing</h2>',
    `<div class="muted">Current user: <strong>${escapeHtml(seat.seatId === 'local-owner' ? 'Owner' : seat.seatId + ' (' + seat.role + ')')}</strong> · Clients you can access: ${authorized.length}</div>`,
    `<div style="margin:10px 0"><label for="intake-client">Destination Client: </label><select id="intake-client">${options}</select></div>`,
    '<div id="intake-dropzone" class="dropzone" tabindex="0">Drag &amp; drop client PDF/CSV/Excel attachments here, or click to select a file.<input id="intake-file" type="file" style="display:none"/></div>',
    '<div id="intake-status" class="muted"></div>',
    `<table><thead><tr><th>File</th><th>Detected type</th><th class="num">Timestamp</th><th>Client</th><th>Actions</th></tr></thead><tbody id="intake-list-body">${filedRows}</tbody></table>`,
    '</section>',
  ].join('');
}

function sheetsClientOptions(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  if (authorized.length === 0) {
    return '<option value="">' + emptyClientOptionLabel(seat) + '</option>';
  }
  return authorized
    .map((c, index) => '<option value="' + escapeHtml(c.clientId) + '"' + (index === 0 ? ' selected' : '') + '>' + escapeHtml(clientPickerLabel(c.displayName)) + '</option>')
    .join('');
}

/** Render the Custom Workpaper Sheets dashboard tab (authorized clients + starter/firm template launcher). */
export function renderCustomSheetsPanel(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  const createDisabled = authorized.length === 0 ? ' disabled' : '';
  return [
    '<section id="panel-sheets" class="panel card">',
    '<h2>Custom Workpaper Sheets &amp; Reusable Templates</h2>',
    '<div class="muted">Live formulas update automatically. Review with three levels of tickmarks, then print or save as a PDF.</div>',
    renderAddClientForm(seat, authorized.length),
    '<div class="form-grid">',
    '<label for="sheets-client">Client</label>',
    '<select id="sheets-client">' + sheetsClientOptions(store, seat) + '</select>',
    '<label for="sheets-template">Template</label>',
    '<select id="sheets-template"><option value="blank">Blank Workpaper</option></select>',
    '<label for="sheets-title">Title</label>',
    '<div class="form-actions"><input id="sheets-title" type="text" placeholder="Workpaper title (optional)"/>',
    '<button id="sheets-create-btn" type="button" class="primary"' + createDisabled + '>New Workpaper Sheet</button></div>',
    '<label for="sheets-xlsx-file">Excel workbook</label>',
    '<div class="form-actions"><input id="sheets-xlsx-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"' + createDisabled + '/>',
    '<button id="sheets-xlsx-import-btn" type="button"' + createDisabled + '>Import Excel workbook</button></div>',
    '</div>',
    '<div id="sheets-xlsx-status" class="muted"></div>',
    '<div id="sheets-status" class="muted"></div>',
    '<div class="table-wrap"><table><thead><tr><th>Ref</th><th>Title</th><th>Period</th><th class="num">Rev</th><th>Actions</th></tr></thead>',
    '<tbody id="sheets-list-body"><tr><td colspan="5" class="muted">Select a client to view workpaper sheets.</td></tr></tbody></table></div>',
    '</section>',
  ].join('');
}
