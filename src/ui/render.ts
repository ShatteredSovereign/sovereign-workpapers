/**
 * Flagship Loopback Web UI HTML renderer with Dark Obsidian / Paper-Light toggle,
 * Sovereign Crown emblem, interactive tabs, drag-and-drop intake tray, and replayable tutorial.
 */
import { injectBillingPanel, injectSupportInfoPanel } from './support-info-panel.ts';
import { getSupportInfo } from '../support/support-info.ts';
import { verifyAuditChain, type WorkpapersStore } from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { WORKPAPERS_CSS, escapeHtml, renderSovereignCrownSvg } from './brand.ts';
import {
  renderCustomSheetsPanel,
  renderDropsPanel,
  renderIntakePanel,
  renderOilGasPanel,
  renderTickTiePanel,
  renderWipPanel,
  INTAKE_TRAY_SCRIPT,
  TB_IMPORT_SCRIPT,
} from './render-views.ts';
import { ADD_CLIENT_SCRIPT } from './client-register-panel.ts';
import { TICK_TIE_SCRIPT } from './tick-tie-panel.ts';
import { ENTITY_PROFILE_SCRIPT, renderEntityProfilePanel } from './entity-profile-panel.ts';
import { LICENSE_CLIENT_SCRIPT, renderLicensePanel } from './license-panel.ts';
import type { ActiveLicenseStatus } from '../support/license-store.ts';

const HEADER_CROWN_SIZE = 34;
const SHEETS_XLSX_SCRIPT = `(function(){
  var btn = document.getElementById('sheets-xlsx-import-btn');
  var input = document.getElementById('sheets-xlsx-file');
  var client = document.getElementById('sheets-client');
  var status = document.getElementById('sheets-xlsx-status');
  if (!btn || !input || !status) return;
  btn.addEventListener('click', function(){
    var file = input.files && input.files[0];
    var clientId = client ? client.value : '';
    if (!file) { status.textContent = 'Choose an Excel workbook first.'; return; }
    if (!clientId) { status.textContent = 'Add or select a client first.'; return; }
    if (!window.confirm('Import ' + file.name + ' as a new workpaper sheet for this client?')) return;
    file.arrayBuffer().then(function(buf){
      return fetch('/api/clients/' + encodeURIComponent(clientId) + '/sheets/import-xlsx?fileName=' + encodeURIComponent(file.name), {
        method: 'POST', headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, body: buf
      });
    }).then(function(res){ return res.json().then(function(payload){ return { ok: res.ok, body: payload }; }); })
      .then(function(out){
        if (!out.ok) { status.textContent = String(out.body && out.body.error ? out.body.error : 'Excel import failed'); return; }
        status.textContent = 'Imported Excel workbook. Reloading…';
        if (window.location.hash !== '#sheets') window.location.hash = 'sheets';
        window.location.reload();
      }).catch(function(){ status.textContent = 'Excel import failed'; });
  });
})();`;
const CLIENT_SCRIPT = `
(function(){
  const root = document.documentElement;
  const saved = localStorage.getItem('swp-theme') || 'dark';
  root.setAttribute('data-theme', saved);
  document.getElementById('theme-toggle')?.addEventListener('click', function(){
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    localStorage.setItem('swp-theme', next);
  });
  function showTab(id){
    if (!id) return;
    const btn = document.querySelector('[data-tab="' + id + '"]');
    const panel = document.getElementById('panel-' + id);
    if (!btn || !panel) return;
    document.querySelectorAll('[data-tab]').forEach(function(b){ b.classList.remove('active'); });
    document.querySelectorAll('.panel').forEach(function(p){ p.classList.remove('active'); });
    btn.classList.add('active');
    panel.classList.add('active');
  }
  document.querySelectorAll('[data-tab]').forEach(function(btn){
    btn.addEventListener('click', function(){
      const id = btn.getAttribute('data-tab');
      showTab(id);
      if (id) history.replaceState(null, '', '#' + id);
    });
  });
  const hashTab = (location.hash || '').replace('#', '');
  if (/^[a-z]+$/.test(hashTab)) showTab(hashTab);
  const dlg = document.getElementById('tutorial-dialog');
  document.getElementById('replay-tutorial')?.addEventListener('click', function(){ dlg?.showModal(); });
  document.getElementById('close-tutorial')?.addEventListener('click', function(){ dlg?.close(); });
  const sc = document.getElementById('sheets-client');
  const stpl = document.getElementById('sheets-template');
  const stitle = document.getElementById('sheets-title');
  const sbody = document.getElementById('sheets-list-body');
  const sstat = document.getElementById('sheets-status');
  async function loadTemplates(){
    if (!stpl) return;
    const r = await fetch('/api/sheets/templates');
    if (!r.ok) return;
    const d = await r.json();
    stpl.textContent = '';
    (d.starterTemplates || []).forEach(function(t){
      const o = document.createElement('option');
      o.value = t.templateId;
      o.textContent = 'Starter: ' + t.title;
      stpl.appendChild(o);
    });
    (d.firmTemplates || []).forEach(function(t){
      const o = document.createElement('option');
      o.value = t.templateId;
      o.textContent = 'Firm: ' + t.title + ' (' + t.templateId + ')';
      stpl.appendChild(o);
    });
  }
  async function loadClientSheets(){
    if (!sc || !sbody || !sc.value) return;
    const r = await fetch('/api/clients/' + encodeURIComponent(sc.value) + '/sheets');
    if (!r.ok) return;
    const d = await r.json();
    sbody.textContent = '';
    if (!d.sheets || d.sheets.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5; td.className = 'muted'; td.textContent = 'No custom workpaper sheets for this client yet.';
      tr.appendChild(td); sbody.appendChild(tr); return;
    }
    d.sheets.forEach(function(s){
      const tr = document.createElement('tr');
      [s.wpRef, s.title, s.periodEnd, String(s.revision)].forEach(function(v, i){
        const td = document.createElement('td'); if (i === 3) td.className = 'num'; td.textContent = v; tr.appendChild(td);
      });
      const act = document.createElement('td');
      const openA = document.createElement('a');
      openA.className = 'btn'; openA.href = '/sheets/' + encodeURIComponent(sc.value) + '/' + encodeURIComponent(s.wpRef); openA.textContent = 'Open Grid';
      const prA = document.createElement('a');
      prA.className = 'btn'; prA.style.marginLeft = '6px'; prA.href = openA.href + '/print'; prA.textContent = 'Print';
      act.appendChild(openA); act.appendChild(prA); tr.appendChild(act); sbody.appendChild(tr);
    });
  }
  sc?.addEventListener('change', function(){ void loadClientSheets(); });
  document.getElementById('sheets-create-btn')?.addEventListener('click', async function(){
    if (!sc || !sc.value) { if (sstat) sstat.textContent = 'Add or select a client first.'; return; }
    const r = await fetch('/api/clients/' + encodeURIComponent(sc.value) + '/sheets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: stpl ? stpl.value : 'blank', title: stitle ? stitle.value : '' })
    });
    const d = await r.json();
    if (sstat) sstat.textContent = r.ok ? ('Created ' + d.sheet.wpRef) : ('Error: ' + (d.error || r.status));
    if (r.ok) { if (stitle) stitle.value = ''; void loadClientSheets(); }
  });
  void loadTemplates();
  void loadClientSheets();
})();
`;

function dashboardTabsHtml(): string {
  return [
    '<nav class="tabs">',
    '<button type="button" class="active" data-tab="wip">WIP (ASC 606)</button>',
    '<button type="button" data-tab="oilgas">Oil &amp; Gas</button>',
    '<button type="button" data-tab="ticktie">Tick-and-Tie</button>',
    '<button type="button" data-tab="drops">Encrypted Drop</button>',
    '<button type="button" data-tab="intake">Global Intake Tray</button><button type="button" data-tab="sheets">Custom Sheets</button>',
    '<button type="button" data-tab="profile">Entity Profile</button>',
    '<button type="button" data-tab="license">License &amp; Updates</button></nav>',
  ].join('');
}

function dashboardTutorialHtml(): string {
  return [
    '<dialog id="tutorial-dialog"><h2>Sovereign Workpapers Quick Tour</h2><ol>',
    '<li><strong>WIP Engine:</strong> Track ASC 606 / IRC §460 percentage-of-completion, loss-job provisions, and export balanced AJEs.</li>',
    '<li><strong>Oil &amp; Gas:</strong> Validate exact 8-decimal DOI decks, Louisiana severance production runs, JIB/COPAS, and 15% depletion caps.</li>',
    '<li><strong>Tick-and-Tie:</strong> Reconcile ERP CSV/JSON/PDF sub-schedules against Trial Balance accounts with penny-exact badges.</li>',
    '<li><strong>Custom Sheets:</strong> Add a client, create a workpaper, enter a formula, then print, save, or export it.</li>',
    '<li><strong>Encrypted Drop &amp; ACL Intake:</strong> Seal AES-256-GCM drops and drag-and-drop files strictly into your authorized clients.</li>',
    '</ol><button id="close-tutorial" type="button" class="primary">Got it</button></dialog>',
  ].join('');
}

/** Render the flagship Sovereign Workpapers dashboard HTML. */
export function renderWorkpapersDashboardHtml(
  store: WorkpapersStore,
  seat: SeatAclContext,
  asOfDate = '2026-12-31',
  licenseStatus?: ActiveLicenseStatus,
): string {
  const auditValid = verifyAuditChain(store.auditLog);
  const html = [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">',
    '<link rel="icon" href="data:,">',
    `<title>Sovereign Workpapers — ${escapeHtml(store.firmName)}</title><style>${WORKPAPERS_CSS}</style></head><body>`,
    `<header><div class="brand">${renderSovereignCrownSvg(HEADER_CROWN_SIZE)}<div><h1>Sovereign Workpapers</h1>`,
    `<div class="muted">${escapeHtml(store.firmName)} · Works privately offline</div></div></div>`,
    '<div class="toolbar"><button id="theme-toggle" type="button">Toggle Obsidian / Paper-Light</button>',
    '<button id="replay-tutorial" type="button">Replay Tutorial</button></div></header>',
    '<div class="cards">',
    `<div class="card"><h2>WIP Jobs</h2><div class="val">${store.wipJobs.length}</div></div>`,
    `<div class="card"><h2>Oil &amp; Gas Decks</h2><div class="val">${store.doiDecks.length}</div></div>`,
    `<div class="card"><h2>Encrypted Drops</h2><div class="val">${store.dropRequests.length}</div></div>`,
    `<div class="card"><h2>Audit Chain</h2><div class="val ${auditValid ? 'ok' : 'err'}">${auditValid ? 'VERIFIED' : 'BROKEN'}</div></div></div>`,
    dashboardTabsHtml(),
    renderWipPanel(store, asOfDate),
    renderOilGasPanel(store),
    renderTickTiePanel(store, seat),
    renderDropsPanel(store),
    renderIntakePanel(store, seat),
    renderCustomSheetsPanel(store, seat),
    renderEntityProfilePanel(store, seat),
    renderLicensePanel(licenseStatus),
    dashboardTutorialHtml(),
    `<script>${CLIENT_SCRIPT}</script><script>${ADD_CLIENT_SCRIPT}</script><script>${SHEETS_XLSX_SCRIPT}</script><script>${INTAKE_TRAY_SCRIPT}</script><script>${TB_IMPORT_SCRIPT}</script><script>${TICK_TIE_SCRIPT}</script><script>${ENTITY_PROFILE_SCRIPT}</script><script>${LICENSE_CLIENT_SCRIPT}</script></body></html>`,
  ].join('');
  return injectBillingPanel(injectSupportInfoPanel(html, getSupportInfo({ taxPackVersion: 'n/a' })), 'workpapers');
}
