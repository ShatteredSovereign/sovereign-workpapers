/**
 * Loopback UI panel and browser script for importing a client Trial Balance
 * from sovereign-accounting JSON or CSV.
 */
import { listAuthorizedClients, type WorkpapersStore } from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { escapeHtml } from './brand.ts';
import { clientPickerLabel } from './client-register-panel.ts';
import { emptyClientOptionLabel } from './client-register-panel.ts';
import { renderLeadSheetRows, renderTrialBalanceRows } from './tb-lead-sheet-view.ts';

function clientOptions(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  if (authorized.length === 0) return '<option value="">' + emptyClientOptionLabel(seat) + '</option>';
  return authorized
    .map((c, index) => {
      const selected = index === 0 ? ' selected' : '';
      return '<option value="' + escapeHtml(c.clientId) + '"' + selected + '>' +
        escapeHtml(clientPickerLabel(c.displayName)) + '</option>';
    })
    .join('');
}

function firstAuthorizedClientId(store: WorkpapersStore, seat: SeatAclContext): string | undefined {
  return listAuthorizedClients(seat, store.clients)[0]?.clientId;
}

/** Render the Trial Balance import controls on the Tick-and-Tie tab. */
export function renderTrialBalanceImportPanel(store: WorkpapersStore, seat: SeatAclContext): string {
  const clientId = firstAuthorizedClientId(store, seat);
  return [
    '<div class="form-grid">',
    '<label for="tb-import-client">Client</label><select id="tb-import-client">' + clientOptions(store, seat) + '</select>',
    '<label for="tb-import-file">Trial Balance file</label>',
    '<div class="form-actions"><input id="tb-import-file" type="file" accept=".json,.csv,.xlsx,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />',
    '<button id="tb-import-btn" type="button" class="primary">Import Trial Balance</button></div>',
    '</div>',
    '<p class="muted" id="tb-import-status">Accepts Sovereign Accounting JSON, tax-handoff JSON, Trial Balance CSV, and Excel .xlsx trial balances.</p>',
    '<div class="table-wrap"><table><thead><tr><th>Account</th><th>Name</th><th class="num">TB Balance</th></tr></thead>',
    '<tbody id="tb-import-body">' + renderTrialBalanceRows(store, clientId) + '</tbody></table></div>',
    '<h3>Lead Sheets</h3>',
    '<div class="table-wrap"><table><thead><tr><th>Section</th><th>Title</th><th class="num">Total</th></tr></thead>',
    '<tbody id="tb-lead-sheet-body">' + renderLeadSheetRows(store, clientId) + '</tbody></table></div>',
  ].join('');
}

function tbImportHelpersJs(): string {
  return [
    'function show(text){ status.textContent = text; }',
    'function formatCents(c){ var n = Number(c); var sign = n < 0 ? "-" : ""; var abs = Math.abs(n); return sign + String(Math.floor(abs / 100)) + "." + String(abs % 100).padStart(2, "0"); }',
    'function cell(text, numeric){ var td = document.createElement("td"); if (numeric) td.className = "num"; td.textContent = text; return td; }',
    'function renderRows(rows){',
    'if (!body) return; body.textContent = "";',
    'if (!rows || rows.length === 0) { var tr = document.createElement("tr"); var td = cell("Import a client Trial Balance to populate lead schedules."); td.colSpan = 3; td.className = "muted"; tr.appendChild(td); body.appendChild(tr); return; }',
    '(rows || []).forEach(function(a){ var tr = document.createElement("tr"); tr.appendChild(cell(a.accountCode || "")); tr.appendChild(cell(a.accountName || "")); tr.appendChild(cell(formatCents(a.balanceCents), true)); body.appendChild(tr); });',
    '}',
    'function renderLeadSheets(sections, errorText){',
    'if (!leadBody) return; leadBody.textContent = "";',
    'if (errorText) { var er = document.createElement("tr"); var et = cell(String(errorText)); et.colSpan = 3; et.className = "muted"; er.appendChild(et); leadBody.appendChild(er); return; }',
    'var rows = (sections || []).filter(function(s){ return s.accounts && s.accounts.length > 0; });',
    'if (rows.length === 0) { var tr = document.createElement("tr"); var td = cell("Lead sheets appear after a mapped Trial Balance is loaded."); td.colSpan = 3; td.className = "muted"; tr.appendChild(td); leadBody.appendChild(tr); return; }',
    'rows.forEach(function(s){ var tr = document.createElement("tr"); tr.appendChild(cell((s.section && s.section.alpha) || "")); tr.appendChild(cell((s.section && s.section.title) || "")); tr.appendChild(cell(formatCents(s.totalCents), true)); leadBody.appendChild(tr); });',
    '}',
  ].join('');
}

function tbImportIoJs(): string {
  return [
    'async function loadTb(){',
    'if (!client || !client.value) return;',
    'var res = await fetch("/api/clients/" + encodeURIComponent(client.value) + "/trial-balance");',
    'if (!res.ok) return;',
    'var data = await res.json();',
    'renderRows(data.trialBalance || []);',
    'renderLeadSheets(data.leadSheets || [], data.leadSheetError);',
    '}',
    'btn.addEventListener("click", function(){',
    'var file = input.files && input.files[0];',
    'var clientId = client ? client.value : "";',
    'if (!file) { show("Choose a Trial Balance JSON, CSV, or Excel file first."); return; }',
    'if (!clientId) { show("Select an authorized client first."); return; }',
    'var url = "/api/clients/" + encodeURIComponent(clientId) + "/trial-balance";',
    'var ready = file.name.toLowerCase().endsWith(".xlsx")',
    '? file.arrayBuffer().then(function(buf){ return fetch(url, { method: "POST", headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, body: buf }); })',
    ': file.text().then(function(raw){ return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: file.name, rawContent: raw }) }); });',
    'ready.then(function(res){ return res.json().then(function(payload){ return { ok: res.ok, body: payload }; }); })',
    '.then(function(out){',
    'if (!out.ok) { show(String(out.body && out.body.error ? out.body.error : "Import failed")); return; }',
    'show("Imported " + out.body.accountCount + " accounts. Debits " + out.body.debitCents + " = credits " + out.body.creditCents + ".");',
    'renderRows(out.body.trialBalance || []);',
    'renderLeadSheets(out.body.leadSheets || [], out.body.leadSheetError);',
    '}).catch(function(){ show("Import failed"); });',
    '});',
    'client && client.addEventListener("change", function(){ void loadTb(); });',
    'void loadTb();',
  ].join('');
}

/** Browser script: POST the selected TB file and refresh the client TB table. */
export const TB_IMPORT_SCRIPT = [
  '(function(){',
  'var btn = document.getElementById("tb-import-btn");',
  'var input = document.getElementById("tb-import-file");',
  'var client = document.getElementById("tb-import-client");',
  'var status = document.getElementById("tb-import-status");',
  'var body = document.getElementById("tb-import-body");',
  'var leadBody = document.getElementById("tb-lead-sheet-body");',
  'if (!btn || !input || !status) return;',
  tbImportHelpersJs(),
  tbImportIoJs(),
  '})();',
].join('');
