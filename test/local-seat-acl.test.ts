import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canAccessClient,
  defaultLocalSeat,
  getClientBooks,
  initStore,
  loadStore,
  saveStore,
  setClientBooks,
  startWorkpapersServer,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';
import { cmdUi, stopActiveUiServer } from '../src/cli/ui-launch.ts';

const BAYOU_TB = [
  { accountCode: '1000', accountName: 'Operating Cash', balanceCents: 1_250_000 },
  { accountCode: '1100', accountName: 'Accounts Receivable', balanceCents: 840_000 },
  { accountCode: '1200', accountName: 'Inventory', balanceCents: 610_000 },
  { accountCode: '1500', accountName: 'Equipment', balanceCents: 2_200_000 },
  { accountCode: '2000', accountName: 'Accounts Payable', balanceCents: -430_000 },
  { accountCode: '2100', accountName: 'Accrued Payroll', balanceCents: -180_000 },
  { accountCode: '2500', accountName: 'Notes Payable', balanceCents: -900_000 },
  { accountCode: '3000', accountName: 'Member Equity', balanceCents: -2_500_000 },
  { accountCode: '4000', accountName: 'Fabrication Revenue', balanceCents: -3_100_000 },
  { accountCode: '5000', accountName: 'Cost of Goods Sold', balanceCents: 1_400_000 },
  { accountCode: '6100', accountName: 'Shop Wages', balanceCents: 520_000 },
  { accountCode: '6200', accountName: 'Rent', balanceCents: 240_000 },
  { accountCode: '7000', accountName: 'Interest Expense', balanceCents: 50_000 },
];

function writeBayouTb(dir: string): string {
  const path = join(dir, 'bayou-tb.json');
  writeFileSync(path, JSON.stringify(BAYOU_TB));
  return path;
}

describe('Solo/local seat client authorization', () => {
  it('lets a default local seat see an imported Trial Balance and lead sheets', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-local-seat-'));
    try {
      assert.equal((await runCli(['init', '--dir', dir, '--firm', 'Solo CPA'])).exitCode, 0);
      const imported = await runCli([
        'client-tb', '--dir', dir, '--client', 'bayou-fab', '--tb', writeBayouTb(dir),
      ]);
      assert.equal(imported.exitCode, 0);
      const store = loadStore(dir);
      assert.equal(store.clients.some((row) => row.clientId === 'bayou-fab'), true);
      assert.equal(getClientBooks(store, 'bayou-fab')?.trialBalance?.length, 13);

      const running = await startWorkpapersServer({ dataDir: dir, port: 0 });
      try {
        const html = await (await fetch(running.url)).text();
        assert.equal(html.includes('No authorized clients assigned to this seat'), false);
        assert.equal(html.includes('Authorized clients: 0'), false);
        assert.ok(html.includes('Clients you can access: 1'));
        assert.ok(html.includes('bayou-fab'));
        assert.ok(html.includes('Operating Cash'));
        assert.ok(html.includes('Cash and Cash Equivalents'));
        assert.ok(html.includes('id="tb-import-client"'));
        assert.ok(html.includes('selected'));

        const clients = await (await fetch(running.url + '/api/clients')).json() as {
          clients: { clientId: string }[];
        };
        assert.deepEqual(clients.clients.map((row) => row.clientId), ['bayou-fab']);

        const tbRes = await fetch(running.url + '/api/clients/bayou-fab/trial-balance');
        assert.equal(tbRes.status, 200);
        const tbBody = await tbRes.json() as {
          trialBalance: { accountCode: string; accountName: string }[];
          leadSheets: { section: { alpha: string; title: string }; accounts: unknown[] }[];
        };
        assert.equal(tbBody.trialBalance.length, 13);
        assert.equal(tbBody.trialBalance[0]?.accountName, 'Operating Cash');
        const cashLead = tbBody.leadSheets.find((section) => section.section.alpha === 'A');
        assert.equal(cashLead?.section.title, 'Cash and Cash Equivalents');
        assert.equal((cashLead?.accounts.length ?? 0) > 0, true);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('discovers clientBooks and client directories that were never registered', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-local-discover-'));
    try {
      const store = initStore(dir, 'Discover Firm');
      saveStore(dir, setClientBooks(store, 'bayou-fab', { trialBalance: BAYOU_TB }));
      mkdirSync(join(dir, 'clients', 'disk-only', 'engagements'), { recursive: true });

      const running = await startWorkpapersServer({ dataDir: dir, port: 0, seat: defaultLocalSeat() });
      try {
        const clients = await (await fetch(running.url + '/api/clients')).json() as {
          clients: { clientId: string }[];
        };
        const ids = clients.clients.map((row) => row.clientId).sort();
        assert.deepEqual(ids, ['bayou-fab', 'disk-only']);
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('Operating Cash'));
        assert.equal(html.includes('Authorized clients: 0'), false);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps unrestricted local seats open and empty explicit ACLs fail-closed', () => {
    assert.equal(canAccessClient(defaultLocalSeat(), 'bayou-fab'), true);
    assert.equal(canAccessClient({ seatId: 'empty', role: 'viewer', allowedClientIds: [] }, 'bayou-fab'), false);
    assert.equal(canAccessClient({
      seatId: 'prep', role: 'preparer', allowedClientIds: ['acme'],
    }, 'hidden'), false);
  });
});

describe('Explicit multi-seat ACL enforcement', () => {
  it('hides unauthorized clients and returns 403 for a restricted seat', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-firm-acl-'));
    try {
      const store = initStore(dir, 'Firm ACL');
      store.clients.push(
        { clientId: 'acme', displayName: 'Acme LLC' },
        { clientId: 'hidden', displayName: 'Hidden LLC' },
      );
      saveStore(dir, setClientBooks(store, 'hidden', { trialBalance: BAYOU_TB }));
      saveStore(dir, setClientBooks(loadStore(dir), 'acme', {
        trialBalance: [
          { accountCode: '1000', accountName: 'Cash', balanceCents: 100 },
          { accountCode: '3000', accountName: 'Equity', balanceCents: -100 },
        ],
      }));

      const running = await startWorkpapersServer({
        dataDir: dir,
        port: 0,
        seat: { seatId: 'prep-ui', role: 'preparer', allowedClientIds: ['acme'] },
      });
      try {
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('acme'));
        assert.equal(html.includes('Hidden LLC'), false);
        assert.equal(html.includes('>hidden<') || html.includes('(hidden)'), false);
        assert.ok(html.includes('Clients you can access: 1'));

        const clients = await (await fetch(running.url + '/api/clients')).json() as {
          clients: { clientId: string }[];
        };
        assert.deepEqual(clients.clients.map((row) => row.clientId), ['acme']);

        const allowed = await fetch(running.url + '/api/clients/acme/trial-balance');
        assert.equal(allowed.status, 200);
        const denied = await fetch(running.url + '/api/clients/hidden/trial-balance');
        assert.equal(denied.status, 403);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces --allowed-clients on swp ui and still blocks CLI imports outside the list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-ui-acl-'));
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      const tbPath = writeBayouTb(dir);
      assert.equal((await runCli([
        'client-tb', '--dir', dir, '--allowed-clients', 'acme', '--client', 'acme', '--tb', tbPath,
      ])).exitCode, 0);
      const deniedCli = await runCli([
        'client-tb', '--dir', dir, '--allowed-clients', 'acme', '--client', 'hidden', '--tb', tbPath,
      ]);
      assert.equal(deniedCli.exitCode, 1);
      assert.ok(deniedCli.stderr.includes('ACL_DENIED'));

      const store = loadStore(dir);
      store.clients.push({ clientId: 'hidden', displayName: 'Hidden LLC' });
      saveStore(dir, store);

      const started = await cmdUi(new Map([
        ['port', '0'], ['no-open', 'true'], ['host', '127.0.0.1'], ['allowed-clients', 'acme'],
      ]), dir);
      try {
        const html = await (await fetch(started.url)).text();
        assert.ok(html.includes('acme'));
        assert.equal(html.includes('Hidden LLC'), false);
        const denied = await fetch(started.url + '/api/clients/hidden/trial-balance');
        assert.equal(denied.status, 403);
      } finally {
        await stopActiveUiServer();
      }
    } finally {
      await stopActiveUiServer();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
