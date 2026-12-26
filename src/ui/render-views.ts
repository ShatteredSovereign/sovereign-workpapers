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

/** Render Construction WIP schedule panel HTML. */
export function renderWipPanel(store: WorkpapersStore, asOfDate: string): string {
  const summary = computeWipSchedule(asOfDate, store.wipJobs);
  const rows =
    summary.jobs.length === 0
      ? '<tr><td colspan="7" class="muted">No WIP jobs loaded yet. Run "swp wip" or import jobs.</td></tr>'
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
export function renderTickTiePanel(store: WorkpapersStore): string {
  const rows =
    store.trialBalance.length === 0
      ? '<tr><td colspan="3" class="muted">No Trial Balance control accounts loaded yet.</td></tr>'
      : store.trialBalance
          .map(
            (a) =>
              `<tr><td>${escapeHtml(a.accountCode)}</td><td>${escapeHtml(a.accountName)}</td>` +
              `<td class="num">${formatCents(a.balanceCents)}</td></tr>`,
          )
          .join('');
  return (
    '<section id="panel-ticktie" class="panel card">' +
    '<h2>ERP-Agnostic Tick-and-Tie Control Accounts</h2>' +
    '<table><thead><tr><th>Account</th><th>Name</th><th class="num">TB Balance</th></tr></thead>' +
    `<tbody>${rows}</tbody></table></section>`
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
      ? '<option value="">No authorized clients assigned to this seat</option>'
      : authorized
          .map((c) => `<option value="${escapeHtml(c.clientId)}">${escapeHtml(c.displayName)} (${escapeHtml(c.clientId)})</option>`)
          .join('');
  const filedRows =
    store.intakeFiles.filter((f) => authorized.some((c) => c.clientId === f.clientId))
      .map(
        (f) =>
          `<tr><td>${escapeHtml(f.clientId)}</td><td>/${escapeHtml(f.subfolder)}</td><td>${escapeHtml(f.fileName)}</td>` +
          `<td class="num">${escapeHtml(f.sha256.slice(0, 12))}…</td></tr>`,
      )
      .join('') || '<tr><td colspan="4" class="muted">No routed intake files for your authorized clients yet.</td></tr>';
  return [
    '<section id="panel-intake" class="panel card">',
    '<h2>ACL-Gated Global Intake Tray &amp; Drag-and-Drop Filing</h2>',
    `<div class="muted">Active seat: <strong>${escapeHtml(seat.seatId)}</strong> (${escapeHtml(seat.role)}) · Authorized clients: ${authorized.length}</div>`,
    `<div style="margin:10px 0"><label for="intake-client">Destination Client (ACL-filtered): </label><select id="intake-client">${options}</select></div>`,
    '<div id="intake-dropzone" class="dropzone" tabindex="0">Drag &amp; drop client PDF/CSV/Excel attachments here, or click to select a file.<input id="intake-file" type="file" style="display:none"/></div>',
    '<div id="intake-status" class="muted"></div>',
    `<table><thead><tr><th>Client</th><th>Subfolder</th><th>File</th><th class="num">SHA-256</th></tr></thead><tbody>${filedRows}</tbody></table>`,
    '</section>',
  ].join('');
}

/** Render the Custom Workpaper Sheets dashboard tab (authorized clients + starter/firm template launcher). */
export function renderCustomSheetsPanel(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  const clientOpts =
    authorized.length === 0
      ? '<option value="">No authorized clients assigned to this seat</option>'
      : authorized
          .map((c) => '<option value="' + escapeHtml(c.clientId) + '">' + escapeHtml(c.displayName) + ' (' + escapeHtml(c.clientId) + ')</option>')
          .join('');
  return [
    '<section id="panel-sheets" class="panel card">',
    '<h2>Custom Workpaper Sheets &amp; Reusable Templates</h2>',
    '<div class="muted">Live deterministic formulas (=SUM, =TB, =WIP, =OG, =TIE), 3-tier review tickmarks, and one-click Print / Save PDF.</div>',
    '<div class="toolbar" style="margin-top:12px">',
    '<select id="sheets-client">' + clientOpts + '</select>',
    '<select id="sheets-template"><option value="blank">Blank Workpaper</option></select>',
    '<input id="sheets-title" type="text" placeholder="Workpaper Title (optional)" style="padding:6px 10px;border-radius:6px;border:1px solid var(--border);background:var(--bg);color:var(--text)"/>',
    '<button id="sheets-create-btn" type="button" class="primary">New Workpaper Sheet</button>',
    '</div>',
    '<div id="sheets-status" class="muted"></div>',
    '<table><thead><tr><th>Ref</th><th>Title</th><th>Period</th><th class="num">Rev</th><th>Actions</th></tr></thead>',
    '<tbody id="sheets-list-body"><tr><td colspan="5" class="muted">Select an authorized client to view workpaper sheets.</td></tr></tbody></table>',
    '</section>',
  ].join('');
}
