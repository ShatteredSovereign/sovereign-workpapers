/**
 * Custom Sheets empty-state copy and Add client form. Restricted seats never
 * see the form; unrestricted owners and partners can add a client in place.
 */
import { canRegisterWorkspaceClient, mergeWorkspaceClients, type WorkpapersStore } from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';

/** Visible picker text: the client name, never the internal ID. */
export function clientPickerLabel(displayName: string): string {
  return displayName;
}

/** Resolve a client name for sheet headers, falling back to the ID only if unnamed. */
export function resolveClientDisplayName(
  store: WorkpapersStore,
  dataDir: string,
  clientId: string,
): string {
  const match = mergeWorkspaceClients(store, dataDir).find((row) => row.clientId === clientId);
  const name = match?.displayName.trim() ?? '';
  return name.length > 0 ? name : clientId;
}

/** Empty client-picker label for Custom Sheets and related selectors. */
export function emptyClientOptionLabel(seat: SeatAclContext): string {
  if (canRegisterWorkspaceClient(seat)) return 'No clients yet';
  return 'No clients assigned to this seat';
}

function emptySheetsHelp(seat: SeatAclContext, authorizedCount: number): string {
  if (authorizedCount > 0) return '';
  if (canRegisterWorkspaceClient(seat)) {
    return '<p class="muted" id="sheets-empty-help">No clients yet. Add a client below, then create a workpaper sheet.</p>';
  }
  return '<p class="muted" id="sheets-empty-help">You do not have access to any clients. Ask the firm owner to assign clients to this seat.</p>';
}

/** Render the Add client form for seats that may register clients. */
export function renderAddClientForm(seat: SeatAclContext, authorizedCount: number): string {
  const help = emptySheetsHelp(seat, authorizedCount);
  if (!canRegisterWorkspaceClient(seat)) return help;
  return [
    help,
    '<div id="sheets-add-client" class="add-client">',
    '<p class="muted">Add a client here. Clients from Sovereign Accounting still appear in the list automatically.</p>',
    '<div class="form-grid">',
    '<label for="sheets-new-client-name">Client name</label>',
    '<div class="form-actions"><input id="sheets-new-client-name" type="text" maxlength="120" autocomplete="organization" placeholder="Bayou Timber Supply LLC"/>',
    '<button id="sheets-add-client-btn" type="button" class="primary">Add client</button></div>',
    '</div>',
    '<details class="advanced-id"><summary>Use a custom short ID</summary>',
    '<div class="form-grid">',
    '<label for="sheets-new-client-id">Short ID</label>',
    '<input id="sheets-new-client-id" type="text" maxlength="64" autocomplete="off" placeholder="bayou-timber-supply-llc"/>',
    '</div></details>',
    '<div id="sheets-add-client-status" class="muted"></div>',
    '</div>',
  ].join('');
}

/** Browser script: POST a new client and reload so every client picker updates. */
export const ADD_CLIENT_SCRIPT = `(function(){
  var btn = document.getElementById('sheets-add-client-btn');
  var nameEl = document.getElementById('sheets-new-client-name');
  var idEl = document.getElementById('sheets-new-client-id');
  var status = document.getElementById('sheets-add-client-status');
  if (!btn || !nameEl || !status) return;
  function show(text, isErr){ status.textContent = text; status.className = isErr ? 'err' : 'muted'; }
  btn.addEventListener('click', function(){
    var displayName = nameEl.value.trim();
    var clientId = idEl ? idEl.value.trim() : '';
    if (!displayName) { show('Enter a client name.', true); return; }
    var body = { displayName: displayName };
    if (clientId) body.clientId = clientId;
    fetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function(res){ return res.json().then(function(payload){ return { ok: res.ok, body: payload }; }); })
      .then(function(out){
        if (!out.ok) { show(String(out.body && out.body.error ? out.body.error : 'Could not add the client'), true); return; }
        show('Added ' + (out.body.client && out.body.client.displayName ? out.body.client.displayName : displayName) + '. Reloading…');
        if (window.location.hash !== '#sheets') window.location.hash = 'sheets';
        window.location.reload();
      }).catch(function(){ show('Could not add the client', true); });
  });
})();`;
