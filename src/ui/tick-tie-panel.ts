/**
 * Tick-and-Tie supporting-schedule importer for CSV, JSON, PDF text, and Excel.
 */
export const TICK_TIE_SCRIPT = `(function(){
  var btn = document.getElementById('tick-schedule-btn');
  var input = document.getElementById('tick-schedule-file');
  var client = document.getElementById('tb-import-client');
  var status = document.getElementById('tick-schedule-status');
  var body = document.getElementById('tick-schedule-body');
  if (!btn || !input || !status) return;
  function show(text, isErr){ status.textContent = text; status.className = isErr ? 'err' : 'muted'; }
  function cell(text, numeric){ var td = document.createElement('td'); if (numeric) td.className = 'num'; td.textContent = text; return td; }
  function money(c){ var n = Number(c); var sign = n < 0 ? '-' : ''; var abs = Math.abs(n); var dollars = String(Math.floor(abs / 100)); var grouped = dollars.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ','); return sign + grouped + '.' + String(abs % 100).padStart(2, '0'); }
  function resultLabel(badge){ if (badge === 'TIED') return 'Tied'; if (badge === 'VARIANCE') return 'Variance'; if (badge === 'MISSING_TB_ACCOUNT') return 'Missing from trial balance'; return badge || ''; }
  function render(lines){
    if (!body) return; body.textContent = '';
    if (!lines || lines.length === 0) { var tr = document.createElement('tr'); var td = cell('No tie-out lines yet.'); td.colSpan = 5; td.className = 'muted'; tr.appendChild(td); body.appendChild(tr); return; }
    lines.forEach(function(line){
      var tr = document.createElement('tr');
      tr.appendChild(cell(line.accountCode || ''));
      tr.appendChild(cell(line.accountName || ''));
      tr.appendChild(cell(money(line.subScheduleTotalCents), true));
      tr.appendChild(cell(line.trialBalanceCents == null ? '' : money(line.trialBalanceCents), true));
      tr.appendChild(cell(resultLabel(line.badge)));
      body.appendChild(tr);
    });
  }
  btn.addEventListener('click', function(){
    var file = input.files && input.files[0];
    var clientId = client ? client.value : '';
    if (!file) { show('Choose a CSV, Excel, JSON, or PDF schedule first.', true); return; }
    if (!clientId) { show('Add or select a client first.', true); return; }
    var lower = file.name.toLowerCase();
    var url = '/api/clients/' + encodeURIComponent(clientId) + '/tick-and-tie';
    var ready = lower.endsWith('.xlsx')
      ? file.arrayBuffer().then(function(buf){
          return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, body: buf });
        })
      : lower.endsWith('.pdf')
        ? file.arrayBuffer().then(function(buf){
            return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: buf });
          })
        : file.text().then(function(raw){
            return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileName: file.name, rawContent: raw }) });
          });
    ready.then(function(res){ return res.json().then(function(bodyJson){ return { ok: res.ok, body: bodyJson }; }); })
      .then(function(out){
        if (!out.ok) { show(String(out.body && out.body.error ? out.body.error : 'Tick-and-tie failed'), true); return; }
        var rec = out.body.reconciliation || {};
        render(rec.lines || []);
        show(String(rec.tiedCount || 0) + ' tied, ' + String(rec.varianceCount || 0) + ' variances, ' + String(rec.missingTbCount || 0) + ' missing from the trial balance.');
      }).catch(function(){ show('Tick-and-tie failed', true); });
  });
})();`;

/** Render the supporting-schedule controls under the Trial Balance importer. */
export function renderTickSchedulePanel(): string {
  return [
    '<h3>Supporting schedule tick-and-tie</h3>',
    '<p class="muted">Compare a CSV, Excel workbook, JSON, or text-based PDF such as a bank statement with the imported Trial Balance. Scanned image PDFs are not supported.</p>',
    '<div class="form-grid">',
    '<label for="tick-schedule-file">Schedule file</label>',
    '<div class="form-actions"><input id="tick-schedule-file" type="file" accept=".csv,.xlsx,.json,.txt,.pdf,text/csv,application/json,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />',
    '<button id="tick-schedule-btn" type="button" class="primary">Run tick-and-tie</button></div>',
    '</div>',
    '<p class="muted" id="tick-schedule-status">Import the Trial Balance first, then choose the supporting schedule.</p>',
    '<div class="table-wrap"><table><thead><tr><th>Account</th><th>Name</th><th class="num">Schedule</th><th class="num">Trial Balance</th><th>Result</th></tr></thead>',
    '<tbody id="tick-schedule-body"><tr><td colspan="5" class="muted">Tie-out results appear after you run tick-and-tie.</td></tr></tbody></table></div>',
  ].join('');
}
