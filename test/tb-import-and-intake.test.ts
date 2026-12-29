import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkpapersError } from '../src/core/index.ts';
import {
  assembleFinancialStatements,
  assembleLeadSheets,
  getClientBooks,
  importTrialBalanceFile,
  importTrialBalanceText,
  initStore,
  loadStore,
  saveStore,
  startWorkpapersServer,
  summarizeTrialBalance,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';
import { csvFieldToCents, jsonFieldToCents, parseIntegerCents } from '../src/domain/tb-import-money.ts';
import { extractTrialBalanceRows } from '../src/domain/tb-import-json.ts';
import { mapTrialBalanceRow } from '../src/domain/tb-import-row.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sovereign-accounting');
const EXPECTED_DEBIT_CENTS = 11_106_000;
const CASH_CENTS = 2_600_000;
const ACCOUNT_COUNT = 11;

function fixture(name: string): string {
  return join(FIXTURES, name);
}

function fixtureText(name: string): string {
  return readFileSync(fixture(name), 'utf8');
}

function assertImportedTb(accounts: readonly { accountCode: string; accountName: string; balanceCents: number }[]): void {
  assert.equal(accounts.length, ACCOUNT_COUNT);
  const cash = accounts.find((row) => row.accountCode === '1000');
  assert.equal(cash?.accountName, 'Business Checking');
  assert.equal(cash?.balanceCents, CASH_CENTS);
  const totals = summarizeTrialBalance(accounts);
  assert.equal(totals.debitCents, EXPECTED_DEBIT_CENTS);
  assert.equal(totals.creditCents, EXPECTED_DEBIT_CENTS);
  assert.equal(totals.balanced, true);
}

function assertLeadPennyRecon(accounts: readonly { accountCode: string; accountName: string; balanceCents: number }[]): void {
  const binder = assembleLeadSheets(accounts);
  const cash = binder.sections.find((section) => section.section.alpha === 'A');
  assert.equal(cash?.totalCents, CASH_CENTS);
  const statements = assembleFinancialStatements(accounts);
  assert.equal(statements.assetsCents, 3_850_000);
  const pennyAbs = accounts.reduce((sum, row) => sum + Math.abs(row.balanceCents), 0);
  assert.equal(pennyAbs, EXPECTED_DEBIT_CENTS * 2);
}

describe('sovereign-accounting Trial Balance import', () => {
  it('parses SA JSON envelopes, tax-handoff, native arrays, and CSV with exact cents', () => {
    assertImportedTb(importTrialBalanceFile(fixture('sa-trial-balance.json')));
    assertImportedTb(importTrialBalanceFile(fixture('sa-tb-json-envelope.json')));
    assertImportedTb(importTrialBalanceFile(fixture('sa-tax-handoff.json')));
    assertImportedTb(importTrialBalanceFile(fixture('prior-year-tb-2025.csv')));
    assertImportedTb(importTrialBalanceFile(fixture('prior-year-tb-2025-standard.csv')));
    const native = importTrialBalanceText(JSON.stringify([
      { accountCode: '1000', accountName: 'Cash', balanceCents: 100 },
      { accountCode: '3000', accountName: 'Equity', balanceCents: -100 },
    ]));
    assert.equal(native.length, 2);
    assert.equal(native[0]?.balanceCents, 100);
    const saRows = importTrialBalanceFile(fixture('sa-trial-balance.json'));
    assertImportedTb(importTrialBalanceText(JSON.stringify({ ok: true, data: { accounts: saRows } })));
    assertImportedTb(importTrialBalanceText(JSON.stringify({ lines: saRows })));
  });

  it('fails closed on empty, unbalanced, ok=false, and missing-row payloads', () => {
    assert.throws(() => importTrialBalanceText('   '), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => importTrialBalanceText('{"ok":false,"data":{"rows":[]}}'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => importTrialBalanceText('{"schemaVersion":"x"}'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => importTrialBalanceText('account_code,account_name,debit,credit\n'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => importTrialBalanceText('foo,bar\n1,2\n'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(
      () => importTrialBalanceText('account_code,account_name,debit,credit\n1000,Cash,10.00,0.00\n'),
      (err: unknown) => err instanceof WorkpapersError && err.code === 'TB_UNBALANCED',
    );
    assert.throws(
      () => importTrialBalanceText(JSON.stringify([{ account: '1000', name: 'Cash', debitCents: 1.5, creditCents: 0 }])),
      (err: unknown) => err instanceof WorkpapersError,
    );
  });

  it('covers money aliases, JSON content envelopes, and fail-closed row mapping', () => {
    assert.equal(parseIntegerCents(12, 'n'), 12);
    assert.equal(parseIntegerCents(' -3 ', 'n'), -3);
    assert.throws(() => parseIntegerCents(1.5, 'n'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => parseIntegerCents('1.5', 'n'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => parseIntegerCents(Number.MAX_SAFE_INTEGER + 1, 'n'), (err: unknown) => err instanceof WorkpapersError);
    assert.equal(jsonFieldToCents(undefined, 'debit'), 0);
    assert.equal(jsonFieldToCents('2600000', 'debitCents'), 2_600_000);
    assert.equal(jsonFieldToCents('26.00', 'debit'), 2_600);
    assert.equal(jsonFieldToCents("'$26.00", 'amount'), 2_600);
    assert.throws(() => jsonFieldToCents(true, 'debit'), (err: unknown) => err instanceof WorkpapersError);
    assert.equal(csvFieldToCents('', 'Debit'), 0);
    assert.equal(csvFieldToCents('2600000', 'DebitCents'), 2_600_000);
    assert.equal(csvFieldToCents('26000.00', 'Debit'), 2_600_000);
    assert.equal(csvFieldToCents('26000', 'Debit'), 2_600_000);
    assert.equal(csvFieldToCents("'-10.00", 'Credit'), -1_000);
    assert.throws(() => csvFieldToCents('abc', 'Debit'), (err: unknown) => err instanceof WorkpapersError);

    const rows = JSON.parse(fixtureText('sa-trial-balance.json')) as { rows: unknown[] };
    assert.equal(extractTrialBalanceRows({ content: JSON.stringify(rows) }).length, ACCOUNT_COUNT);
    assert.equal(extractTrialBalanceRows({ sixColumnTrialBalance: { rows: rows.rows } }).length, ACCOUNT_COUNT);
    assert.throws(() => extractTrialBalanceRows('nope'), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(
      () => extractTrialBalanceRows({ data: { data: { data: { data: { data: { rows: [] } } } } } }),
      (err: unknown) => err instanceof WorkpapersError,
    );
    assert.throws(() => mapTrialBalanceRow(null, false), (err: unknown) => err instanceof WorkpapersError);
    assert.throws(() => mapTrialBalanceRow({ account: '1000', name: 'Cash' }, false), (err: unknown) => err instanceof WorkpapersError);
    assert.equal(mapTrialBalanceRow({ account: 1000, balance: '26.00' }, false).accountName, '1000');
    assert.equal(mapTrialBalanceRow({ acct: '1000', description: 'Cash', signedBalance: '26.00' }, true).balanceCents, 2_600);

    const dollarJson = importTrialBalanceText(JSON.stringify([
      { account: '1000', name: 'Cash', debit: '10.00', credit: '0.00' },
      { account: '3000', name: 'Equity', debit: '0.00', credit: '10.00' },
    ]));
    assert.equal(dollarJson[0]?.balanceCents, 1_000);
    const bomCsv = importTrialBalanceText('\uFEFFAccountNumber,AccountName,DebitCents,CreditCents\n1000,Cash,100,0\n3000,Equity,0,100\n');
    assert.equal(bomCsv[1]?.balanceCents, -100);
    const skipped = importTrialBalanceText('account_code,account_name,debit,credit\n\n1000,Cash,1.00,0.00\n3000,Equity,0.00,1.00\n');
    assert.equal(skipped.length, 2);
  });

  it('loads SA JSON and CSV into a client engagement and WP-CUST-01 with penny recon', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-sa-tb-'));
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      const base = ['--dir', dir, '--seat', 'owner-1', '--role', 'owner', '--allowed-clients', 'acme', '--client', 'acme'];
      const jsonLoad = await runCli(['client-tb', ...base, '--tb', fixture('sa-tb-json-envelope.json'), '--as-of', '2025-12-31']);
      assert.equal(jsonLoad.exitCode, 0);
      const jsonBody = JSON.parse(jsonLoad.stdout) as { accountCount: number; debitCents: number; creditCents: number };
      assert.equal(jsonBody.accountCount, ACCOUNT_COUNT);
      assert.equal(jsonBody.debitCents, EXPECTED_DEBIT_CENTS);
      assert.equal(jsonBody.creditCents, EXPECTED_DEBIT_CENTS);

      const csvLoad = await runCli(['client-tb', ...base, '--tb', fixture('prior-year-tb-2025.csv')]);
      assert.equal(csvLoad.exitCode, 0);
      const books = getClientBooks(loadStore(dir), 'acme');
      assert.ok(books?.trialBalance);
      assertImportedTb(books.trialBalance);
      assertLeadPennyRecon(books.trialBalance);

      const created = await runCli([
        'engagement-create', ...base, '--year', '2025', '--name', 'Northshore S-Corp',
        '--tb', fixture('sa-tax-handoff.json'),
      ]);
      assert.equal(created.exitCode, 0);

      assert.equal((await runCli(['sheet-new', ...base, '--title', 'Cash lead', '--period', '2025-12-31'])).exitCode, 0);
      assert.equal((await runCli(['sheet-set', ...base, '--ref', 'WP-CUST-01', '--cell', 'A1', '--input', '=TB("1000")'])).exitCode, 0);
      const calc = await runCli(['sheet-calc', ...base, '--ref', 'WP-CUST-01']);
      assert.equal(calc.exitCode, 0);
      assert.ok(calc.stdout.includes('"26000"'));

      const subPath = join(dir, 'cash-sub.csv');
      writeFileSync(subPath, 'accountCode,description,amount,category\n1000,Business Checking,26000.00,CASH\n');
      const tick = await runCli(['tick-tie', '--sub', subPath, '--tb', fixture('sa-trial-balance.json'), '--format', 'csv']);
      assert.equal(tick.exitCode, 0);
      assert.ok(tick.stdout.includes('TIED') || tick.stdout.includes('1000'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Intake Tray list refresh and UI Trial Balance import', () => {
  it('lists uploaded intake files immediately and imports SA TB over HTTP', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-intake-ui-'));
    try {
      const store = initStore(dir, 'Intake Firm');
      store.clients.push(
        { clientId: 'acme', displayName: 'Acme LLC' },
        { clientId: 'hidden', displayName: 'Hidden LLC' },
      );
      store.intakeFiles.push({
        clientId: 'hidden', subfolder: 'Tax Docs', fileName: 'secret.csv',
        relativePath: 'clients/hidden/Tax Docs/secret.csv', sha256: 'b'.repeat(64),
        routedBySeatId: 'owner-1', routedAtUtc: '2026-12-26T00:00:00Z', injectionFlags: [],
      });
      saveStore(dir, store);

      const running = await startWorkpapersServer({
        dataDir: dir,
        port: 0,
        seat: { seatId: 'prep-ui', role: 'preparer', allowedClientIds: ['acme'] },
      });
      try {
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('id="intake-list-body"'));
        assert.ok(html.includes('refreshIntakeTray'));
        assert.ok(html.includes('/api/intake'));
        assert.ok(html.includes('Import Trial Balance'));
        assert.equal(html.includes('No client files have been imported yet.'), true);

        const emptyList = await (await fetch(`${running.url}/api/intake`)).json() as { files: { fileName: string }[] };
        assert.deepEqual(emptyList.files.map((row) => row.fileName), []);

        const csv = fixtureText('prior-year-tb-2025-standard.csv');
        const routed = await fetch(`${running.url}/api/intake/route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetClientId: 'acme', fileName: 'prior-year-tb-2025.csv', rawContent: csv }),
        });
        assert.equal(routed.status, 200);
        const listed = await (await fetch(`${running.url}/api/intake`)).json() as {
          files: { fileName: string; subfolder: string; routedAtUtc: string; clientId: string; relativePath: string }[];
        };
        assert.equal(listed.files.length, 1);
        assert.equal(listed.files[0]?.fileName, 'prior-year-tb-2025.csv');
        assert.ok((listed.files[0]?.subfolder ?? '').length > 0);
        assert.ok((listed.files[0]?.routedAtUtc ?? '').length > 0);
        assert.equal(listed.files[0]?.clientId, 'acme');
        assert.ok((listed.files[0]?.relativePath ?? '').includes('prior-year-tb-2025.csv'));

        const refreshedHtml = await (await fetch(running.url)).text();
        assert.ok(refreshedHtml.includes('prior-year-tb-2025.csv'));
        assert.equal(refreshedHtml.includes('secret.csv'), false);

        const imported = await fetch(`${running.url}/api/clients/acme/trial-balance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: 'sa-trial-balance.json', rawContent: fixtureText('sa-trial-balance.json') }),
        });
        assert.equal(imported.status, 200);
        const importedBody = await imported.json() as { accountCount: number; debitCents: number; creditCents: number };
        assert.equal(importedBody.accountCount, ACCOUNT_COUNT);
        assert.equal(importedBody.debitCents, EXPECTED_DEBIT_CENTS);
        assert.equal(importedBody.creditCents, EXPECTED_DEBIT_CENTS);

        const listedTb = await (await fetch(`${running.url}/api/clients/acme/trial-balance`)).json() as {
          trialBalance: { accountCode: string; balanceCents: number }[];
        };
        assert.equal(listedTb.trialBalance.find((row) => row.accountCode === '1000')?.balanceCents, CASH_CENTS);

        const denied = await fetch(`${running.url}/api/clients/hidden/trial-balance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawContent: fixtureText('sa-trial-balance.json') }),
        });
        assert.equal(denied.status, 403);

        const csrf = await fetch(`${running.url}/api/clients/acme/trial-balance`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ rawContent: fixtureText('sa-trial-balance.json') }),
        });
        assert.equal(csrf.status, 403);

        const missing = await fetch(`${running.url}/api/clients/acme/trial-balance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(missing.status, 400);

        const method = await fetch(`${running.url}/api/clients/acme/trial-balance`, { method: 'PUT' });
        assert.equal(method.status, 400);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
