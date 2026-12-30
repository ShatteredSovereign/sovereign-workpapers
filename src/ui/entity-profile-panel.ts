/**
 * Dashboard panel and browser script for importing entity-profile.json.
 * Status text never includes a raw EIN; the server returns a masked EIN only.
 */
import { listAuthorizedClients, maskEinTin, type WorkpapersStore } from '../domain/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { escapeHtml } from './brand.ts';
import { emptyClientOptionLabel } from './client-register-panel.ts';

function currentClientSummary(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  const first = authorized[0];
  if (first === undefined) {
    return '<p class="muted">No client is open yet. Import a saved business profile to fill in the client and engagement details.</p>';
  }
  const profile = first.entityProfile;
  if (profile === undefined) {
    return '<p>Current client: <strong>' + escapeHtml(first.displayName) + '</strong> · no entity profile loaded.</p>';
  }
  const ein = profile.ein === undefined ? '' : ' · EIN <span class="mono">' + escapeHtml(maskEinTin(profile.ein)) + '</span>';
  return '<p>Current client: <strong>' + escapeHtml(profile.legalName) + '</strong>' + ein + '</p>';
}

function clientOptions(store: WorkpapersStore, seat: SeatAclContext): string {
  const authorized = listAuthorizedClients(seat, store.clients);
  if (authorized.length === 0) return '<option value="">' + emptyClientOptionLabel(seat) + '</option>';
  return authorized
    .map((c, index) => '<option value="' + escapeHtml(c.clientId) + '"' + (index === 0 ? ' selected' : '') + '>' + escapeHtml(c.displayName) + '</option>')
    .join('');
}

/** Render the entity-profile import panel with masked client status. */
export function renderEntityProfilePanel(store: WorkpapersStore, seat: SeatAclContext): string {
  return [
    '<section id="panel-profile" class="panel card">',
    '<h2>Business Profile · Client and Engagement Details</h2>',
    currentClientSummary(store, seat),
    '<div class="toolbar">',
    '<label for="entity-profile-client">Client </label><select id="entity-profile-client">' + clientOptions(store, seat) + '</select>',
    '<input id="entity-profile-file" type="file" accept="application/json,.json" />',
    '<button id="entity-profile-import" type="button" class="primary">Import Profile</button>',
    '</div>',
    '<p class="muted" id="entity-profile-status">EIN values stay masked as **-***XXXX in every status message.</p>',
    '</section>',
  ].join('');
}

/** Browser script: POST the selected JSON file to the loopback import endpoint. */
export const ENTITY_PROFILE_SCRIPT = `(function(){
  var btn = document.getElementById('entity-profile-import');
  var input = document.getElementById('entity-profile-file');
  var client = document.getElementById('entity-profile-client');
  var status = document.getElementById('entity-profile-status');
  if (!btn || !input || !status) return;
  function show(text){ status.textContent = text; }
  btn.addEventListener('click', function(){
    var file = input.files && input.files[0];
    var clientId = client ? client.value : '';
    if (!file) { show('Choose an entity-profile.json file first.'); return; }
    if (!clientId) { show('Select an authorized client first.'); return; }
    file.text().then(function(raw){
      var body = JSON.parse(raw);
      body.clientId = clientId;
      return fetch('/api/entity-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }).then(function(res){ return res.json().then(function(payload){ return { ok: res.ok, body: payload }; }); })
      .then(function(out){
        if (!out.ok) { show(String(out.body && out.body.error ? out.body.error : 'Import failed')); return; }
        show('Imported ' + out.body.legalName + ' (' + (out.body.maskedEin || 'no EIN') + '). Reloading…');
        window.location.reload();
      }).catch(function(){ show('Import failed'); });
  });
})();`;
