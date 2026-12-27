import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initStore, saveStore, startWorkpapersServer } from '../src/index.ts';
import { checkForUpdate } from '../src/cli/check-update.ts';
import { computeBuildAgeDays, maybeEmitBuildAgeHint } from '../src/cli/update-notice.ts';
import { runCli } from '../src/cli/main.ts';

describe('CLI (swp) & Flagship Loopback Web UI', () => {
  it('runs all core CLI commands end-to-end', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-cli-'));
    try {
      assert.equal((await runCli(['--help'])).exitCode, 0);
      assert.equal((await runCli(['--version'])).exitCode, 0);
      assert.equal((await runCli(['nonexistent'])).exitCode, 1);

      const fb = await runCli(['feedback']);
      assert.equal(fb.exitCode, 0);
      assert.ok(fb.stdout.includes('ShatteredSovereign/sovereign-workpapers'));

      const initRes = await runCli(['init', '--dir', dir, '--firm', 'Castille CPA']);
      assert.equal(initRes.exitCode, 0);

      const wipFile = join(dir, 'wip.json');
      const ajeFile = join(dir, 'aje.json');
      writeFileSync(wipFile, JSON.stringify([{
        jobId: 'J1', jobName: 'Levee', baseContractCents: 100_000, approvedChangeOrdersCents: 0,
        costsIncurredToDateCents: 50_000, estimatedCostToCompleteCents: 50_000, billingsToDateCents: 40_000,
      }]));
      assert.equal((await runCli(['wip', '--input', wipFile, '--out-aje', ajeFile])).exitCode, 0);

      const ogFile = join(dir, 'og.json');
      writeFileSync(ogFile, JSON.stringify({
        wellId: 'W1', wellName: 'Sabine #1',
        owners: [{ ownerId: 'O1', ownerName: 'Op', interestType: 'WI', wiFixed8: 100_000_000, nriFixed8: 100_000_000 }],
        production: { period: '2026-12', oilBbl: 10, oilPriceCentsPerBbl: 7000, gasMcf: 0, gasPriceCentsPerMcf: 0 },
        jib: { period: '2026-12', leaseOperatingExpenseCents: 5000, copasOverheadCents: 1000, workoverExpenseCents: 0 },
      }));
      assert.equal((await runCli(['oil-gas', '--input', ogFile])).exitCode, 0);

      const subFile = join(dir, 'sub.csv');
      const tbFile = join(dir, 'tb.json');
      writeFileSync(subFile, 'accountCode,description,amount,category\n1250,WIP,100.00,WIP\n');
      writeFileSync(tbFile, JSON.stringify([
        { accountCode: '1250', accountName: 'WIP', balanceCents: 10_000 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -10_000 },
      ]));
      assert.equal((await runCli(['tick-tie', '--sub=' + subFile, '--tb', tbFile, '--format=csv'])).exitCode, 0);
      const subJson = join(dir, 'sub.json');
      writeFileSync(subJson, JSON.stringify([{ accountCode: '1250', description: 'WIP', amount: '100.00', category: 'WIP' }]));
      assert.equal((await runCli(['tick-tie', '--sub', subJson, '--tb', tbFile, '--format', 'json'])).exitCode, 0);
      const subPdf = join(dir, 'sub.txt');
      writeFileSync(subPdf, 'Account | Description | Amount | Category\n1250 | WIP | 100.00 | WIP\n');
      assert.equal((await runCli(['tick-tie', '--sub', subPdf, '--tb', tbFile, '--format', 'pdf-text'])).exitCode, 0);
      assert.equal((await runCli(['wip'])).exitCode, 1);

      const reqFile = join(dir, 'req.json');
      const envFile = join(dir, 'env.json');
      const outFile = join(dir, 'opened.csv');
      assert.equal((await runCli([
        'drop-create', '--client', 'c1', '--title', 'Docs', '--passcode', 'Secret#99',
        '--expires', '2099-12-31T23:59:59Z', '--out', reqFile,
      ])).exitCode, 0);
      assert.equal((await runCli([
        'drop-seal', '--request', reqFile, '--file', subFile, '--passcode', 'Secret#99', '--out', envFile,
      ])).exitCode, 0);
      assert.equal((await runCli([
        'drop-open', '--envelope', envFile, '--passcode', 'Secret#99', '--out', outFile,
      ])).exitCode, 0);

      assert.equal((await runCli([
        'intake-route', '--dir', dir, '--seat', 's1', '--allowed-clients', 'c1', '--client', 'c1', '--file', subFile,
      ])).exitCode, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles manual check-update and offline >90-day TTY stderr build-age hint', async () => {
    const okRes = await checkForUpdate(() => Promise.resolve(new Response(JSON.stringify({ version: '0.9.0' }), { status: 200 })));
    assert.equal(okRes.updateAvailable, true);
    const errRes = await checkForUpdate(() => Promise.resolve(new Response('', { status: 500 })));
    assert.equal(errRes.latestVersion, null);
    const offRes = await checkForUpdate(() => Promise.reject(new Error('offline')));
    assert.equal(offRes.latestVersion, null);

    let captured = '';
    const futureMs = Date.parse('2027-06-01T00:00:00Z');
    assert.ok(computeBuildAgeDays(futureMs) > 90);
    assert.equal(maybeEmitBuildAgeHint(false, false, (l) => { captured += l; }, futureMs), false);
    assert.equal(maybeEmitBuildAgeHint(true, true, (l) => { captured += l; }, futureMs), false);
    assert.equal(maybeEmitBuildAgeHint(true, false, (l) => { captured += l; }, futureMs), true);
    assert.ok(captured.includes('swp check-update'));
  });

  it('serves flagship 127.0.0.1 Web UI with theme toggle, crown SVG, Replay Tutorial, and ACL-gated intake API', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-ui-'));
    const store = initStore(dir, 'Infinite Systems Demo');
    store.clients.push(
      { clientId: 'c-allowed', displayName: 'Allowed Client' },
      { clientId: 'c-hidden', displayName: 'Hidden Client' },
    );
    store.wipJobs.push({
      jobId: 'J-UI', jobName: 'UI Bridge', baseContractCents: 100_000, approvedChangeOrdersCents: 0,
      costsIncurredToDateCents: 50_000, estimatedCostToCompleteCents: 50_000, billingsToDateCents: 40_000,
    });
    store.doiDecks.push({
      wellId: 'W-UI', wellName: 'UI Well', totalWiFixed8: 100_000_000, totalRevenueInterestFixed8: 100_000_000,
      owners: [{ ownerId: 'O1', ownerName: 'Op', interestType: 'WI', wiFixed8: 100_000_000, nriFixed8: 100_000_000 }],
    });
    store.trialBalance.push({ accountCode: '1250', accountName: 'WIP Underbillings', balanceCents: 10_000 });
    store.dropRequests.push({
      schema: 'sovereign.drop.request.v1', dropId: 'd-1', clientId: 'c-allowed', title: 'Bank Docs',
      createdAtUtc: '2026-12-26T00:00:00Z', expiresAtUtc: '2026-12-31T23:59:59Z',
      passcodeSaltHex: '00'.repeat(16), passcodeHashHex: '00'.repeat(32),
    });
    store.intakeFiles.push({
      clientId: 'c-allowed', subfolder: 'Bank Statements', fileName: 'stmt.csv',
      relativePath: 'clients/c-allowed/Bank Statements/stmt.csv', sha256: 'a'.repeat(64),
      routedBySeatId: 'prep-ui', routedAtUtc: '2026-12-26T00:00:00Z', injectionFlags: [],
    });
    saveStore(dir, store);

    const running = await startWorkpapersServer({
      dataDir: dir,
      port: 0,
      seat: { seatId: 'prep-ui', role: 'preparer', allowedClientIds: ['c-allowed'] },
    });
    try {
      assert.ok(running.url.startsWith('http://127.0.0.1:'));
      const htmlRes = await fetch(running.url);
      const html = await htmlRes.text();
      assert.equal(htmlRes.status, 200);
      assert.ok(html.includes('sov-crown'));
      assert.ok(html.includes('Replay Tutorial'));
      assert.ok(html.includes('Toggle Obsidian / Paper-Light'));
      assert.ok(html.includes('tabular-nums'));
      assert.ok(html.includes('c-allowed'));
      assert.equal(html.includes('c-hidden'), false);

      const health = await (await fetch(`${running.url}/api/health`)).json() as { status: string };
      assert.equal(health.status, 'ok');

      const wipRes = await fetch(`${running.url}/api/wip`);
      assert.equal(wipRes.status, 200);

      const clients = await (await fetch(`${running.url}/api/clients`)).json() as { clients: { clientId: string }[] };
      assert.deepEqual(clients.clients.map((c) => c.clientId), ['c-allowed']);

      const goodRoute = await fetch(`${running.url}/api/intake/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetClientId: 'c-allowed', fileName: '1099-nec.txt', rawContent: 'IRS Form 1099' }),
      });
      assert.equal(goodRoute.status, 200);

      const blockedRoute = await fetch(`${running.url}/api/intake/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetClientId: 'c-hidden', fileName: 'secret.txt', rawContent: 'snooping' }),
      });
      assert.equal(blockedRoute.status, 403);

      const notFound = await fetch(`${running.url}/api/missing`);
      assert.equal(notFound.status, 404);
      const badMethod = await fetch(`${running.url}/api/missing`, { method: 'POST' });
      assert.equal(badMethod.status, 404);
      const badJson = await fetch(`${running.url}/api/intake/route`, { method: 'POST', body: '{bad' });
      assert.equal(badJson.status, 400);
    } finally {
      await running.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
