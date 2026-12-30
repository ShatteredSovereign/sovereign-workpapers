import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli/main.ts';
import {
  canRegisterWorkspaceClient,
  defaultLocalSeat,
  loadStore,
  registerWorkspaceClient,
  saveStore,
  slugClientIdFromName,
  startWorkpapersServer,
} from '../src/index.ts';
import type { SeatAclContext } from '../src/module-contract/index.ts';

const JSON_HDR = { 'Content-Type': 'application/json' };

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = JSON_HDR): Promise<Response> {
  return fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

describe('Workpapers-native client registration', () => {
  it('lets an owner add a client on a fresh install, then create, compute, and export a sheet', async () => {
    const dir = tempDir('swp-add-client-');
    try {
      assert.equal((await runCli(['init', '--dir', dir, '--firm', 'Pelican Bayou CPAs LLP'])).exitCode, 0);
      const running = await startWorkpapersServer({ dataDir: dir, port: 0 });
      try {
        const html = await (await fetch(running.url)).text();
        assert.equal(html.includes('No authorized clients assigned to this seat'), false);
        assert.ok(html.includes('No clients yet'));
        assert.ok(html.includes('id="sheets-add-client-btn"'));
        assert.ok(html.includes('Add a client below'));
        assert.ok(html.includes("window.location.hash !== '#sheets'"));
        assert.ok(html.includes('window.location.reload()'));
        assert.ok(html.includes('showTab'));

        const createdClient = await postJson(running.url + '/api/clients', {
          displayName: 'Bayou Timber Supply LLC',
        });
        assert.equal(createdClient.status, 201, await createdClient.clone().text());
        const clientBody = await createdClient.json() as { client: { clientId: string; displayName: string } };
        assert.equal(clientBody.client.clientId, 'bayou-timber-supply-llc');
        assert.equal(clientBody.client.displayName, 'Bayou Timber Supply LLC');

        const htmlAfter = await (await fetch(running.url)).text();
        assert.ok(htmlAfter.includes('bayou-timber-supply-llc'));
        assert.ok(htmlAfter.includes('Bayou Timber Supply LLC'));
        assert.equal(htmlAfter.includes('Bayou Timber Supply LLC (bayou-timber-supply-llc)'), false);
        assert.ok(htmlAfter.includes('Use a custom short ID'));

        const createdSheet = await postJson(running.url + '/api/clients/bayou-timber-supply-llc/sheets', {
          templateId: 'blank',
          title: 'Cash lead',
        });
        assert.equal(createdSheet.status, 201, await createdSheet.clone().text());
        const sheetBody = await createdSheet.json() as { sheet: { wpRef: string; revision: number } };
        const wpRef = sheetBody.sheet.wpRef;

        const patched = await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets/' + wpRef + '/cells', {
          method: 'PATCH',
          headers: JSON_HDR,
          body: JSON.stringify({
            expectedRevision: sheetBody.sheet.revision,
            cells: { A1: { input: '10' }, A2: { input: '15' }, A3: { input: '=SUM(A1:A2)' } },
          }),
        });
        assert.equal(patched.status, 200, await patched.clone().text());
        const computed = await patched.json() as { evaluated: { cachedResults: Record<string, { v: string }> } };
        assert.equal(computed.evaluated.cachedResults['A3']?.v, '25');

        const csv = await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets/' + wpRef + '/export.csv');
        assert.equal(csv.status, 200);
        const csvText = await csv.text();
        assert.ok(csvText.includes('25'));

        const gridJs = await (await fetch(running.url + '/sheets/grid.js')).text();
        assert.ok(gridJs.includes("pageshow"));
        const gridHtml = await (await fetch(running.url + '/sheets/bayou-timber-supply-llc/' + wpRef)).text();
        assert.ok(gridHtml.includes('table#sheet-grid td.num{text-align:right'));
        assert.ok(gridHtml.includes('Client: Bayou Timber Supply LLC'));
        assert.equal(gridHtml.includes('Client: bayou-timber-supply-llc'), false);

        const store = loadStore(dir);
        assert.equal(store.clients.some((row) => row.clientId === 'bayou-timber-supply-llc'), true);
        assert.equal(store.auditLog.some((row) => row.action === 'CLIENT_REGISTERED'), true);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps Sovereign Accounting clients selectable after a Workpapers client is added', async () => {
    const suite = tempDir('swp-add-plus-sa-');
    try {
      const wpDir = join(suite, 'modules', 'sovereign-workpapers');
      const books = join(suite, 'modules', 'sovereign-accounting', 'atelier-homes', '2026');
      mkdirSync(wpDir, { recursive: true });
      mkdirSync(books, { recursive: true });
      writeFileSync(join(books, 'books.sqlite'), '');
      assert.equal((await runCli(['init', '--dir', wpDir, '--firm', 'Suite CPA'])).exitCode, 0);
      const running = await startWorkpapersServer({ dataDir: wpDir, port: 0 });
      try {
        const added = await postJson(running.url + '/api/clients', { displayName: 'Local Only Client' });
        assert.equal(added.status, 201, await added.clone().text());
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('atelier-homes'));
        assert.ok(html.includes('local-only-client'));
        const dup = await postJson(running.url + '/api/clients', {
          displayName: 'Atelier Homes',
          clientId: 'atelier-homes',
        });
        assert.equal(dup.status, 400);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(suite, { recursive: true, force: true });
    }
  });

  it('blocks restricted staff from seeing or granting themselves clients', async () => {
    const dir = tempDir('swp-add-acl-');
    try {
      assert.equal((await runCli(['init', '--dir', dir, '--firm', 'Firm ACL'])).exitCode, 0);
      assert.equal((await runCli([
        'client-add', '--dir', dir, '--name', 'Acme LLC', '--client', 'acme',
      ])).exitCode, 0);
      assert.equal((await runCli([
        'client-add', '--dir', dir, '--name', 'Hidden LLC', '--client', 'hidden',
      ])).exitCode, 0);

      const restricted: SeatAclContext = { seatId: 'prep-1', role: 'preparer', allowedClientIds: ['acme'] };
      const running = await startWorkpapersServer({ dataDir: dir, port: 0, seat: restricted });
      try {
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('acme'));
        assert.equal(html.includes('Hidden LLC'), false);
        assert.equal(html.includes('id="sheets-add-client-btn"'), false);
        assert.equal(html.includes('Add a client below'), false);

        const grant = await postJson(running.url + '/api/clients', {
          displayName: 'Stolen Client',
          clientId: 'stolen',
        });
        assert.equal(grant.status, 403);
        const listed = await (await fetch(running.url + '/api/clients')).json() as { clients: { clientId: string }[] };
        assert.deepEqual(listed.clients.map((row) => row.clientId), ['acme']);
        const hiddenSheet = await fetch(running.url + '/api/clients/hidden/sheets');
        assert.equal(hiddenSheet.status, 403);
      } finally {
        await running.close();
      }

      const emptyRestricted = await startWorkpapersServer({
        dataDir: dir,
        port: 0,
        seat: { seatId: 'viewer-1', role: 'viewer', allowedClientIds: [] },
      });
      try {
        const html = await (await fetch(emptyRestricted.url)).text();
        assert.ok(html.includes('You do not have access to any clients'));
        assert.equal(html.includes('id="sheets-add-client-btn"'), false);
        const denied = await postJson(emptyRestricted.url + '/api/clients', { displayName: 'Nope' });
        assert.equal(denied.status, 403);
      } finally {
        await emptyRestricted.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects hostile names, reserved IDs, CSRF, and unauthorized roles', async () => {
    const dir = tempDir('swp-add-hostile-');
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      const running = await startWorkpapersServer({ dataDir: dir, port: 0, seat: defaultLocalSeat() });
      try {
        const xss = await postJson(running.url + '/api/clients', {
          displayName: '<script>alert(1)</script> Safe Co',
        });
        assert.equal(xss.status, 201, await xss.clone().text());
        const html = await (await fetch(running.url)).text();
        assert.equal(html.includes('<script>alert(1)</script>'), false);
        assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; Safe Co'));

        const traversal = await postJson(running.url + '/api/clients', {
          displayName: 'Escape',
          clientId: '../escape',
        });
        assert.equal(traversal.status, 400);

        const reserved = await postJson(running.url + '/api/clients', {
          displayName: 'Console',
          clientId: 'CON',
        });
        assert.equal(reserved.status, 400);

        const proto = await postJson(running.url + '/api/clients', {
          displayName: 'Proto',
          clientId: '__proto__',
        });
        assert.equal(proto.status, 400);

        const noType = await fetch(running.url + '/api/clients', {
          method: 'POST',
          body: JSON.stringify({ displayName: 'No Type' }),
        });
        assert.equal(noType.status, 403);

        const cross = await fetch(running.url + '/api/clients', {
          method: 'POST',
          headers: { ...JSON_HDR, 'Sec-Fetch-Site': 'cross-site' },
          body: JSON.stringify({ displayName: 'Cross Site' }),
        });
        assert.equal(cross.status, 403);

        const malformed = await fetch(running.url + '/api/clients', {
          method: 'POST',
          headers: JSON_HDR,
          body: '{not-json',
        });
        assert.equal(malformed.status, 400);

        const emptyName = await postJson(running.url + '/api/clients', { displayName: '   ' });
        assert.equal(emptyName.status, 400);

        const missingName = await postJson(running.url + '/api/clients', { clientId: 'no-name' });
        assert.equal(missingName.status, 400);

        const badIdType = await postJson(running.url + '/api/clients', { displayName: 'Typed', clientId: 12 });
        assert.equal(badIdType.status, 400);

        const symbolsOnly = await postJson(running.url + '/api/clients', { displayName: '!!!' });
        assert.equal(symbolsOnly.status, 400);
      } finally {
        await running.close();
      }

      const preparer = await startWorkpapersServer({
        dataDir: dir,
        port: 0,
        seat: { seatId: 'prep-open', role: 'preparer', allowedClientIds: [], unrestrictedClients: true },
      });
      try {
        const denied = await postJson(preparer.url + '/api/clients', { displayName: 'Prep Client' });
        assert.equal(denied.status, 403);
        const html = await (await fetch(preparer.url)).text();
        assert.equal(html.includes('id="sheets-add-client-btn"'), false);
      } finally {
        await preparer.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('registers clients from the CLI and keeps restricted CLI seats fail-closed', async () => {
    const dir = tempDir('swp-add-cli-');
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      const added = await runCli(['client-add', '--dir', dir, '--name', 'Café Rouge LLC']);
      assert.equal(added.exitCode, 0, added.stderr);
      assert.ok(added.stdout.includes('cafe-rouge-llc'));

      const denied = await runCli([
        'client-add', '--dir', dir, '--name', 'Blocked', '--allowed-clients', 'cafe-rouge-llc',
      ]);
      assert.equal(denied.exitCode, 1);
      assert.ok(denied.stderr.includes('ACL_DENIED'));

      const roleDenied = await runCli([
        'client-add', '--dir', dir, '--name', 'Viewer Co', '--role', 'viewer',
      ]);
      assert.equal(roleDenied.exitCode, 1);
      assert.ok(roleDenied.stderr.includes('UNAUTHORIZED'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('registers a large client list without dropping rows or leaking restricted IDs', async () => {
    const dir = tempDir('swp-add-stress-');
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      const started = Date.now();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < 200; i++) {
        const added = await runCli([
          'client-add', '--dir', dir, '--name', 'Client ' + String(i), '--client', 'client-' + String(i),
        ]);
        assert.equal(added.exitCode, 0, added.stderr);
      }
      const elapsedMs = Date.now() - started;
      const heapDelta = process.memoryUsage().heapUsed - before;
      const running = await startWorkpapersServer({ dataDir: dir, port: 0 });
      try {
        const listed = await (await fetch(running.url + '/api/clients')).json() as { clients: { clientId: string }[] };
        assert.equal(listed.clients.length, 200);
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('client-0'));
        assert.ok(html.includes('client-199'));
      } finally {
        await running.close();
      }
      const restricted = await startWorkpapersServer({
        dataDir: dir,
        port: 0,
        seat: { seatId: 'prep-one', role: 'preparer', allowedClientIds: ['client-7'] },
      });
      try {
        const listed = await (await fetch(restricted.url + '/api/clients')).json() as { clients: { clientId: string }[] };
        assert.deepEqual(listed.clients.map((row) => row.clientId), ['client-7']);
      } finally {
        await restricted.close();
      }
      assert.equal(elapsedMs < 30_000, true, 'client registration took ' + String(elapsedMs) + 'ms');
      assert.equal(heapDelta < 80 * 1024 * 1024, true, 'heap grew by ' + String(heapDelta));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('builds stable slugs and only lets unrestricted owners or partners register', () => {
    assert.equal(slugClientIdFromName('Bayou Timber Supply LLC'), 'bayou-timber-supply-llc');
    assert.equal(slugClientIdFromName('Café Rouge'), 'cafe-rouge');
    assert.equal(slugClientIdFromName('!!!'), '');
    assert.equal(canRegisterWorkspaceClient(defaultLocalSeat()), true);
    assert.equal(canRegisterWorkspaceClient({
      seatId: 'p', role: 'partner', allowedClientIds: [], unrestrictedClients: true,
    }), true);
    assert.equal(canRegisterWorkspaceClient({
      seatId: 'r', role: 'owner', allowedClientIds: ['acme'],
    }), false);
    assert.equal(canRegisterWorkspaceClient({
      seatId: 'v', role: 'viewer', allowedClientIds: [], unrestrictedClients: true,
    }), false);
  });

  it('starts from the desktop launch path on an empty modules folder and can add a client', async () => {
    const suite = tempDir('swp-desktop-launch-');
    try {
      const wpDir = join(suite, 'modules', 'sovereign-workpapers');
      mkdirSync(wpDir, { recursive: true });
      const running = await startWorkpapersServer({ dataDir: wpDir, port: 0 });
      try {
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('id="sheets-add-client-btn"'));
        assert.ok(html.includes('No clients yet'));
        const created = await postJson(running.url + '/api/clients', { displayName: 'Bayou Timber Supply LLC' });
        assert.equal(created.status, 201, await created.clone().text());
        const after = await (await fetch(running.url)).text();
        assert.ok(after.includes('Bayou Timber Supply LLC'));
        assert.equal(after.includes('Bayou Timber Supply LLC (bayou-timber-supply-llc)'), false);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(suite, { recursive: true, force: true });
    }
  });

  it('lets a newly added client import a trial balance, lead sheets, tick-and-tie, and Excel', async () => {
    const dir = tempDir('swp-add-follow-on-');
    try {
      assert.equal((await runCli(['init', '--dir', dir, '--firm', 'Follow On CPA'])).exitCode, 0);
      const running = await startWorkpapersServer({ dataDir: dir, port: 0 });
      try {
        assert.equal((await postJson(running.url + '/api/clients', { displayName: 'Bayou Timber Supply LLC' })).status, 201);
        const tbCsv = 'account_code,account_name,debit,credit\n1000,Cash,100.00,0.00\n3000,Equity,0.00,100.00\n';
        const tbRes = await postJson(running.url + '/api/clients/bayou-timber-supply-llc/trial-balance', {
          fileName: 'tb.csv', rawContent: tbCsv,
        });
        assert.equal(tbRes.status, 200, await tbRes.clone().text());
        const tbBody = await tbRes.json() as { leadSheets: { section: { title: string } }[] };
        assert.ok(tbBody.leadSheets.some((row) => row.section.title === 'Cash and Cash Equivalents'));

        const tied = await postJson(running.url + '/api/clients/bayou-timber-supply-llc/tick-and-tie', {
          fileName: 'cash.csv',
          rawContent: 'accountCode,description,amount\n1000,Cash,100.00\n',
        });
        assert.equal(tied.status, 200, await tied.clone().text());
        const tiedBody = await tied.json() as { reconciliation: { tiedCount: number; lines: { badge: string }[] } };
        assert.equal(tiedBody.reconciliation.lines[0]?.badge, 'TIED');

        const pdf = await postJson(running.url + '/api/clients/bayou-timber-supply-llc/tick-and-tie', {
          fileName: 'cash-extract.txt',
          rawContent: '1000 | Cash | 100.00\n',
        });
        assert.equal(pdf.status, 200, await pdf.clone().text());

        const createdSheet = await postJson(running.url + '/api/clients/bayou-timber-supply-llc/sheets', {
          templateId: 'blank', title: 'Excel source',
        });
        assert.equal(createdSheet.status, 201);
        const sheetBody = await createdSheet.json() as { sheet: { wpRef: string; revision: number } };
        await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets/' + sheetBody.sheet.wpRef + '/cells', {
          method: 'PATCH',
          headers: JSON_HDR,
          body: JSON.stringify({
            expectedRevision: sheetBody.sheet.revision,
            cells: {
              A1: { input: 'accountCode' }, B1: { input: 'description' }, C1: { input: 'amount' },
              A2: { input: '1000' }, B2: { input: 'Cash' }, C2: { input: '100.00' },
            },
          }),
        });
        const xlsx = await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets/' + sheetBody.sheet.wpRef + '/export.xlsx');
        assert.equal(xlsx.status, 200);
        const xlsxBytes = Buffer.from(await xlsx.arrayBuffer());
        const xlsxTie = await fetch(running.url + '/api/clients/bayou-timber-supply-llc/tick-and-tie', {
          method: 'POST',
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
          body: xlsxBytes,
        });
        assert.equal(xlsxTie.status, 200, await xlsxTie.clone().text());

        const imported = await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets/import-xlsx?fileName=cash.xlsx&title=Imported%20Cash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
          body: xlsxBytes,
        });
        assert.equal(imported.status, 201, await imported.clone().text());
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('Import Excel workbook'));
        assert.ok(html.includes('Run tick-and-tie'));
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when the workspace already has the maximum number of clients', async () => {
    const dir = tempDir('swp-add-cap-');
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      const store = loadStore(dir);
      for (let i = 0; i < 2000; i++) {
        store.clients.push({ clientId: 'cap-' + String(i), displayName: 'Cap ' + String(i) });
      }
      saveStore(dir, store);
      assert.throws(
        () => registerWorkspaceClient(dir, defaultLocalSeat(), { displayName: 'One More' }),
        /maximum number of clients/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
