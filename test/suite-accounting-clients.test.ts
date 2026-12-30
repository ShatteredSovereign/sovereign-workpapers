import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli/main.ts';
import { startWorkpapersServer } from '../src/index.ts';

/**
 * Regression: in Sovereign Suite desktop the Workpapers data dir is <Data Folder>/modules/sovereign-workpapers
 * and Accounting clients live in <Data Folder>/modules/sovereign-accounting/<slug>/<year>/books.sqlite.
 * The Custom Sheets client selector must list those clients so a sheet can be created from the UI.
 */
describe('Suite desktop: Workpapers lists clients created in Sovereign Accounting', () => {
  it('shows an Accounting client in the Custom Sheets selector and lets the UI create a sheet for it', async () => {
    const suite = mkdtempSync(join(tmpdir(), 'swp-suite-'));
    try {
      const wpDir = join(suite, 'modules', 'sovereign-workpapers');
      const books = join(suite, 'modules', 'sovereign-accounting', 'bayou-timber-supply-llc', '2026');
      mkdirSync(wpDir, { recursive: true });
      mkdirSync(books, { recursive: true });
      writeFileSync(join(books, 'books.sqlite'), '');
      // A folder without books is not a client.
      mkdirSync(join(suite, 'modules', 'sovereign-accounting', 'not-a-client'), { recursive: true });
      assert.equal((await runCli(['init', '--dir', wpDir, '--firm', 'Suite CPA'])).exitCode, 0);

      const running = await startWorkpapersServer({ dataDir: wpDir, port: 0 });
      try {
        const html = await (await fetch(running.url)).text();
        assert.equal(html.includes('No authorized clients assigned to this seat'), false);
        assert.ok(html.includes('bayou-timber-supply-llc'));
        assert.ok(html.includes('Bayou Timber Supply Llc'));
        assert.equal(html.includes('not-a-client'), false);

        const created = await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ templateId: 'blank', title: 'E2E Cash Lead Sheet' }),
        });
        assert.equal(created.status, 201, await created.clone().text());
        const list = await (await fetch(running.url + '/api/clients/bayou-timber-supply-llc/sheets')).json() as { sheets: { title: string }[] };
        assert.ok(list.sheets.some((s) => s.title === 'E2E Cash Lead Sheet'));
      } finally {
        await running.close();
      }
    } finally {
      rmSync(suite, { recursive: true, force: true });
    }
  });

  it('does not treat sibling folders as clients outside the Suite modules layout', async () => {
    const root = mkdtempSync(join(tmpdir(), 'swp-standalone-'));
    try {
      const wpDir = join(root, 'sovereign-workpapers');
      mkdirSync(join(root, 'sovereign-accounting', 'other-client', '2026'), { recursive: true });
      writeFileSync(join(root, 'sovereign-accounting', 'other-client', '2026', 'books.sqlite'), '');
      mkdirSync(wpDir, { recursive: true });
      assert.equal((await runCli(['init', '--dir', wpDir, '--firm', 'Solo CPA'])).exitCode, 0);
      const running = await startWorkpapersServer({ dataDir: wpDir, port: 0 });
      try {
        const html = await (await fetch(running.url)).text();
        assert.equal(html.includes('other-client'), false);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
