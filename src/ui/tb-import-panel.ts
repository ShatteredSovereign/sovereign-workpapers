/**
 * Loopback UI panel and browser script for importing a client Trial Balance
 * from sovereign-accounting JSON or CSV.
 */
import { listAuthorizedClients, type WorkpapersStore } from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { escapeHtml } from './brand.ts';

function clientOptions(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  if (authorized.length === 0) return '<option value="">No authorized clients assigned to this seat</option>';
  return authorized
    .map((c) => '<option value="' + escapeHtml(c.clientId) + '">' + escapeHtml(c.displayName) + ' (' + escapeHtml(c.clientId) + ')</option>')
    .join('');
}

/** Render the Trial Balance import controls on the Tick-and-Tie tab. */
export function renderTrialBalanceImportPanel(store: WorkpapersStore, seat: SeatAclContext): string {
  return [
    '<div class="toolbar" style="margin:12px 0">',
    '<label for="tb-import-client">Client </label><select id="tb-import-client">' + clientOptions(store, seat) + '</select>',
    '<input id="tb-import-file" type="file" accept=".json,.csv,application/json,text/csv" />',
    '<button id="tb-import-btn" type="button" class="primary">Import Trial Balance</button>',
    '</div>',
    '<p class="muted" id="tb-import-status">Accepts sovereign-accounting JSON envelopes, tax-handoff JSON, and Trial Balance CSV.</p>',
    '<table><thead><tr><th>Account</th><th>Name</th><th class="num">TB Balance</th></tr></thead>',
    '<tbody id="tb-import-body"><tr><td colspan="3" class="muted">Import a client Trial Balance to populate lead schedules.</td></tr></tbody></table>',
  ].join('');
}

/** Browser script: POST the selected TB file and refresh the client TB table. */
export const TB_IMPORT_SCRIPT = `(function(){
  var btn = document.getElementById('tb-import-btn');
  var input = document.getElementById('tb-import-file');
  var client = document.getElementById('tb-import-client');
  var status = document.getElementById('tb-import-status');
  var body = document.getElementById('tb-import-body');
  if (!btn || !input || !status) return;
  function show(text){ status.textContent = text; }
  function renderRows(rows){
    if (!body) return;
    body.textContent = '';
    (rows || []).forEach(function(a){
      var tr = document.createElement('tr');
      [a.accountCode, a.accountName, String(a.balanceCents)].forEach(function(v, i){
        var td = document.createElement('td'); if (i === 2) td.className = 'num'; td.textContent = v; tr.appendChild(td);
      });
      body.appendChild(tr);
    });
  }
  async function loadTb(){
    if (!client || !client.value) return;
    var res = await fetch('/api/clients/' + encodeURIComponent(client.value) + '/trial-balance');
    if (!res.ok) return;
    var data = await res.json();
    renderRows(data.trialBalance || []);
  }
  btn.addEventListener('click', function(){
    var file = input.files && input.files[0];
    var clientId = client ? client.value : '';
    if (!file) { show('Choose a Trial Balance JSON or CSV file first.'); return; }
    if (!clientId) { show('Select an authorized client first.'); return; }
    file.text().then(function(raw){
      return fetch('/api/clients/' + encodeURIComponent(clientId) + '/trial-balance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, rawContent: raw })
      });
    }).then(function(res){ return res.json().then(function(payload){ return { ok: res.ok, body: payload }; }); })
      .then(function(out){
        if (!out.ok) { show(String(out.body && out.body.error ? out.body.error : 'Import failed')); return; }
        show('Imported ' + out.body.accountCount + ' accounts. Debits ' + out.body.debitCents + ' = credits ' + out.body.creditCents + '.');
        renderRows(out.body.trialBalance || []);
      }).catch(function(){ show('Import failed'); });
  });
  client && client.addEventListener('change', function(){ void loadTb(); });
  void loadTb();
})();`;
