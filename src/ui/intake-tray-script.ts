/**
 * Browser script for Intake Tray upload plus immediate list refresh.
 * Dynamic cells use textContent only (WP-CS-05).
 */

/** Empty-state copy shown when the authorized seat has no routed intake files. */
export const INTAKE_EMPTY_TEXT = 'No routed intake files for your authorized clients yet.';

/** Loopback path that lists ACL-filtered intake files. */
export function intakeListPath(): string {
  return '/api/intake';
}

/** Loopback path that routes one uploaded intake file. */
export function intakeRoutePath(): string {
  return '/api/intake/route';
}

function intakeTrayHelpersJs(): string {
  return [
    'function cell(text, numeric){',
    'var td = document.createElement("td");',
    'if (numeric) td.className = "num";',
    'td.textContent = text;',
    'return td;',
    '}',
    'function emptyRow(){',
    'var tr = document.createElement("tr");',
    'var td = document.createElement("td");',
    'td.colSpan = 5; td.className = "muted";',
    'td.textContent = ' + JSON.stringify(INTAKE_EMPTY_TEXT) + ';',
    'tr.appendChild(td);',
    'return tr;',
    '}',
  ].join('');
}

function intakeTrayRenderJs(): string {
  return [
    'function renderFiles(files){',
    'if (!body) return;',
    'body.textContent = "";',
    'if (!files || files.length === 0) { body.appendChild(emptyRow()); return; }',
    'files.forEach(function(f){',
    'var tr = document.createElement("tr");',
    'tr.appendChild(cell(f.fileName || ""));',
    'tr.appendChild(cell(f.subfolder || ""));',
    'tr.appendChild(cell(f.routedAtUtc || "", true));',
    'tr.appendChild(cell(f.clientId || ""));',
    'tr.appendChild(cell(f.relativePath || ""));',
    'body.appendChild(tr);',
    '});',
    '}',
  ].join('');
}

function intakeTrayIoJs(): string {
  return [
    'async function refreshIntakeTray(){',
    'var res = await fetch(' + JSON.stringify(intakeListPath()) + ');',
    'if (!res.ok) return;',
    'var data = await res.json();',
    'renderFiles(data.files || []);',
    '}',
    'async function sendFile(file){',
    'var sel = document.getElementById("intake-client");',
    'var clientId = sel ? sel.value : "";',
    'var text = await file.text();',
    'var res = await fetch(' + JSON.stringify(intakeRoutePath()) + ', {',
    'method: "POST", headers: { "Content-Type": "application/json" },',
    'body: JSON.stringify({ targetClientId: clientId, fileName: file.name, rawContent: text })',
    '});',
    'var payload = await res.json();',
    'if (st) st.textContent = res.ok ? ("Routed: " + payload.status + " -> " + payload.record.relativePath) : ("Blocked: " + (payload.error || res.status));',
    'if (res.ok) await refreshIntakeTray();',
    '}',
  ].join('');
}

function intakeTrayBindJs(): string {
  return [
    'dz && dz.addEventListener("click", function(){ fi && fi.click(); });',
    'fi && fi.addEventListener("change", function(){ if (fi.files && fi.files[0]) void sendFile(fi.files[0]); });',
    'dz && dz.addEventListener("dragover", function(e){ e.preventDefault(); });',
    'dz && dz.addEventListener("drop", function(e){ e.preventDefault(); if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) void sendFile(e.dataTransfer.files[0]); });',
    'void refreshIntakeTray();',
  ].join('');
}

/** Build the Intake Tray browser script that uploads a file and refreshes the list. */
export function buildIntakeTrayScript(): string {
  return [
    '(function(){',
    'var dz = document.getElementById("intake-dropzone");',
    'var fi = document.getElementById("intake-file");',
    'var st = document.getElementById("intake-status");',
    'var body = document.getElementById("intake-list-body");',
    intakeTrayHelpersJs(),
    intakeTrayRenderJs(),
    intakeTrayIoJs(),
    intakeTrayBindJs(),
    '})();',
  ].join('');
}

/** Browser script injected into the flagship dashboard HTML. */
export const INTAKE_TRAY_SCRIPT = buildIntakeTrayScript();
