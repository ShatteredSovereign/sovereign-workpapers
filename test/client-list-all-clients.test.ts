import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdUi, stopActiveUiServer } from '../src/cli/ui-launch.ts';
import { parseUiSeatFromFlags } from '../src/cli/ui-seat.ts';
import { runCli } from '../src/cli/main.ts';
import { initStore } from '../src/index.ts';
import { renderTickSchedulePanel, TICK_TIE_SCRIPT } from '../src/ui/tick-tie-panel.ts';

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe('client-list and --all-clients', () => {
  it('lists registered and Accounting-discovered clients as JSON IDs and names', async () => {
    const suite = tempDir('swp-client-list-');
    try {
      const wpDir = join(suite, 'modules', 'sovereign-workpapers');
      const books = join(suite, 'modules', 'sovereign-accounting', 'atelier-homes', '2026');
      mkdirSync(wpDir, { recursive: true });
      mkdirSync(books, { recursive: true });
      writeFileSync(join(books, 'books.sqlite'), '');
      assert.equal((await runCli(['init', '--dir', wpDir, '--firm', 'Suite CPA'])).exitCode, 0);
      assert.equal((await runCli(['client-add', '--dir', wpDir, '--name', 'Zebra LLC', '--client', 'zebra'])).exitCode, 0);
      assert.equal((await runCli(['client-add', '--dir', wpDir, '--name', 'Acme LLC', '--client', 'acme'])).exitCode, 0);

      const listed = await runCli(['client-list', '--dir', wpDir, '--json']);
      assert.equal(listed.exitCode, 0, listed.stderr);
      const body = JSON.parse(listed.stdout) as { clients: { clientId: string; displayName: string }[] };
      assert.deepEqual(body.clients, [
        { clientId: 'acme', displayName: 'Acme LLC' },
        { clientId: 'atelier-homes', displayName: 'Atelier Homes' },
        { clientId: 'zebra', displayName: 'Zebra LLC' },
      ]);
      assert.equal(listed.stdout.includes('entityProfile'), false);

      const missing = await runCli(['client-list', '--dir', join(suite, 'missing'), '--json']);
      assert.equal(missing.exitCode, 1);
      assert.ok(missing.stderr.includes('not initialized'));
    } finally {
      rmSync(suite, { recursive: true, force: true });
    }
  });

  it('lets a reviewer with --all-clients see every client and still cannot add one', async () => {
    assert.equal(parseUiSeatFromFlags(new Map([['role', 'reviewer'], ['all-clients', 'true']])).unrestrictedClients, true);
    assert.throws(
      () => parseUiSeatFromFlags(new Map([['role', 'reviewer'], ['all-clients', 'yes']])),
      /without a value/,
    );

    const dir = tempDir('swp-reviewer-all-');
    try {
      initStore(dir, 'Review Firm');
      assert.equal((await runCli(['client-add', '--dir', dir, '--name', 'Acme LLC', '--client', 'acme'])).exitCode, 0);

      const reviewer = await cmdUi(new Map([
        ['port', '0'], ['no-open', 'true'], ['seat', 'rev-all'], ['role', 'reviewer'], ['all-clients', 'true'],
      ]), dir);
      try {
        const html = await (await fetch(reviewer.url)).text();
        assert.ok(html.includes('Acme LLC'));
        assert.equal(html.includes('id="sheets-add-client-btn"'), false);
        const denied = await fetch(reviewer.url + '/api/clients', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'Nope' }),
        });
        assert.equal(denied.status, 403);
      } finally {
        await stopActiveUiServer();
      }

      const closed = await cmdUi(new Map([
        ['port', '0'], ['no-open', 'true'], ['seat', 'rev-1'], ['role', 'reviewer'],
      ]), dir);
      try {
        const html = await (await fetch(closed.url)).text();
        assert.equal(html.includes('Acme LLC'), false);
        assert.ok(html.includes('You do not have access to any clients'));
      } finally {
        await stopActiveUiServer();
      }
    } finally {
      await stopActiveUiServer();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('formats tick-and-tie results with aligned amounts and plain wording', () => {
    const html = renderTickSchedulePanel();
    assert.ok(html.includes('<th class="num">Schedule</th>'));
    assert.ok(html.includes('<th class="num">Trial Balance</th>'));
    assert.ok(TICK_TIE_SCRIPT.includes("replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',')"));
    assert.ok(TICK_TIE_SCRIPT.includes("return 'Tied'"));
    assert.ok(TICK_TIE_SCRIPT.includes('Missing from trial balance'));
    assert.ok(TICK_TIE_SCRIPT.includes('missing from the trial balance.'));
    assert.equal(TICK_TIE_SCRIPT.includes('missing TB'), false);
    assert.equal(html.includes('TIED'), false);
  });
});
