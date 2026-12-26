import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { initStore, loadStore, saveStore, setClientBooks } from '../src/domain/index.ts';
import {
  applySheetSignOff,
  createSheetFromTemplate,
  getStarterTemplate,
  listFirmTemplates,
  listStarterTemplates,
  loadFirmTemplate,
  loadSheet,
  recalcWorkbook,
  saveSheet,
} from '../src/domain/sheets/index.ts';
import type { SeatAclContext } from '../src/module-contract/index.ts';
import { startWorkpapersServer } from '../src/ui/index.ts';

function makeWorkspace(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'swp-p2-'));
  initStore(dir, 'Castille & Partners CPA');
  const store = loadStore(dir);
  store.clients.push(
    { clientId: 'acme', displayName: 'Acme Builders LLC' },
    { clientId: 'beta', displayName: 'Beta Energy Corp' },
  );
  const updated = setClientBooks(store, 'acme', {
    trialBalance: [
      { accountCode: '1010', accountName: 'Operating Cash', balanceCents: 1250000 },
      { accountCode: '1410', accountName: 'Prepaid Expenses', balanceCents: 500000 },
      { accountCode: '1600', accountName: 'Fixed Assets Cost', balanceCents: 2500000 },
      { accountCode: '2100', accountName: 'Accrued Liabilities', balanceCents: 300000 },
      { accountCode: '2500', accountName: 'Long-Term Debt', balanceCents: 1000000 },
    ],
  });
  saveStore(dir, updated);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function rawLoopbackRequest(
  baseUrl: string,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  const parsed = new URL(path, baseUrl);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers,
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

describe('Phase 2: Starter CPA Templates & Firm Templates', () => {
  it('lists all 6 built-in CPA starter templates and blocks prototype key lookups (FM-026)', () => {
    const list = listStarterTemplates();
    assert.equal(list.length, 6);
    const ids = list.map((t) => t.templateId).sort();
    assert.deepEqual(ids, ['accruals', 'blank', 'cash-recon', 'debt-interest', 'fixed-asset-rollforward', 'prepaids']);
    assert.equal(getStarterTemplate('__proto__'), undefined);
    assert.equal(getStarterTemplate('constructor'), undefined);
    assert.equal(getStarterTemplate('nonexistent'), undefined);
  });

  it('creates and evaluates sheets from all 6 starter templates and CLI --template flag', async () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const seat: SeatAclContext = { seatId: 'partner-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store: loadStore(dir) };
      assert.deepEqual(listFirmTemplates(ctx), []);
      assert.equal(loadFirmTemplate(ctx, 'missing-tpl'), undefined);

      const cashRec = createSheetFromTemplate(ctx, {
        clientId: 'acme',
        templateId: 'cash-recon',
        periodEnd: '2026-12-31',
      });
      assert.equal(cashRec.sheet.provenance.templateId, 'cash-recon');
      const evaluated = recalcWorkbook(ctx, 'acme', cashRec.sheet.wpRef);
      assert.equal(evaluated.cachedResults['B8']?.v, '12500');
      assert.equal(evaluated.cachedResults['B10']?.v, 'VARIANCE');

      const cliRes = await runCli([
        'sheet-new',
        '--dir', dir,
        '--seat', 'partner-1',
        '--role', 'partner',
        '--allowed-clients', 'acme',
        '--client', 'acme',
        '--template', 'prepaids',
        '--title', 'FY26 Prepaids',
      ]);
      assert.equal(cliRes.exitCode, 0);
      const parsed = JSON.parse(cliRes.stdout) as { wpRef: string; title: string };
      assert.equal(parsed.wpRef, 'WP-CUST-02');
      assert.equal(parsed.title, 'FY26 Prepaids');

      assert.throws(() =>
        createSheetFromTemplate(ctx, { clientId: 'acme', templateId: 'does-not-exist', periodEnd: '2026-12-31' }),
      );
    } finally {
      cleanup();
    }
  });
});

describe('Phase 2: Loopback CSRF, Host/Origin, ACL, Full HTTP Lifecycle & XSS/Print', () => {
  it('enforces fail-closed CSRF (Host, Origin, Sec-Fetch-Site, Content-Type) on all sheet routes (WP-CS-08)', async () => {
    const { dir, cleanup } = makeWorkspace();
    const seat: SeatAclContext = { seatId: 'owner-1', role: 'owner', allowedClientIds: ['acme'] };
    const srv = await startWorkpapersServer({ dataDir: dir, port: 0, seat });
    try {
      const badHost = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { Host: 'evil.com' },
      });
      assert.equal(badHost.status, 403);

      const badHostSub = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { Host: '127.0.0.1.evil.com' },
      });
      assert.equal(badHostSub.status, 403);

      const crossSite = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      assert.equal(crossSite.status, 403);

      const badOrigin = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { Origin: 'http://evil.com' },
      });
      assert.equal(badOrigin.status, 403);

      const nullOrigin = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { Origin: 'null' },
      });
      assert.equal(nullOrigin.status, 403);

      const wrongPortOrigin = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { Origin: 'http://127.0.0.1:1' },
      });
      assert.equal(wrongPortOrigin.status, 403);

      const badContentType = await rawLoopbackRequest(srv.url, '/api/clients/acme/sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      assert.equal(badContentType.status, 403);

      const okRes = await rawLoopbackRequest(srv.url, '/api/sheets/templates', {
        headers: { Origin: srv.url, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers['x-content-type-options'], 'nosniff');
      assert.equal(okRes.headers['x-frame-options'], 'DENY');
    } finally {
      await srv.close();
      cleanup();
    }
  });

  it('runs full HTTP sheet CRUD, paste, CSV import/export, 3-tier review, lock/unlock, conflict 409, and firm template round-trip', async () => {
    const { dir, cleanup } = makeWorkspace();
    const seat: SeatAclContext = { seatId: 'partner-1', role: 'partner', allowedClientIds: ['acme'] };
    const srv = await startWorkpapersServer({ dataDir: dir, port: 0, seat });
    const jsonHdr = { 'Content-Type': 'application/json', Origin: srv.url, 'Sec-Fetch-Site': 'same-origin' };
    try {
      // Dashboard has Custom Sheets tab; grid.js serves vanilla JS
      const dash = await fetch(srv.url + '/');
      assert.equal(dash.status, 200);
      const dashHtml = await dash.text();
      assert.ok(dashHtml.includes('data-tab="sheets"'));
      assert.ok(dashHtml.includes('id="panel-sheets"'));

      const jsRes = await fetch(srv.url + '/sheets/grid.js');
      assert.equal(jsRes.status, 200);
      assert.ok((jsRes.headers.get('content-type') ?? '').includes('application/javascript'));

      // Create from starter template
      const createRes = await fetch(srv.url + '/api/clients/acme/sheets', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ templateId: 'cash-recon', periodEnd: '2026-12-31' }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { sheet: { wpRef: string; revision: number }; locked: boolean };
      const wpRef = created.sheet.wpRef;
      assert.equal(wpRef, 'WP-CUST-01');
      assert.equal(created.locked, false);

      // List client sheets
      const listRes = await fetch(srv.url + '/api/clients/acme/sheets');
      assert.equal(listRes.status, 200);
      const listData = (await listRes.json()) as { sheets: { wpRef: string }[] };
      assert.equal(listData.sheets.length, 1);

      // Patch cells with currency, parens, percent, and styles -> ties to TB 1010 ($12,500)
      const patchRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/cells', {
        method: 'PATCH',
        headers: jsonHdr,
        body: JSON.stringify({
          expectedRevision: 1,
          cells: {
            B3: { input: '$13,000.00', format: 'currency', decimals: 2, bold: false, align: 'right' },
            B4: { input: '500', format: 'number', decimals: 2 },
            B5: { input: '1000' },
            D3: { input: '(250.50)' },
            D4: { input: '12.5%' },
            D5: { input: 'clear-me' },
          },
        }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as {
        sheet: { revision: number };
        evaluated: { cachedResults: Record<string, { t: string; v: string }> };
      };
      assert.equal(patched.sheet.revision, 2);
      assert.equal(patched.evaluated.cachedResults['B6']?.v, '12500');
      assert.equal(patched.evaluated.cachedResults['B10']?.v, 'TIED');
      assert.equal(patched.evaluated.cachedResults['D3']?.v, '-250.5');
      assert.equal(patched.evaluated.cachedResults['D4']?.v, '0.125');

      // Delete a cell via null patch + optimistic conflict check (409)
      const conflictRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/cells', {
        method: 'PATCH',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 1, cells: { D5: null } }),
      });
      assert.equal(conflictRes.status, 409);

      // Paste TSV range
      const pasteRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/paste', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 2, startCell: 'E1', text: 'Note\tVal\nCheck\t42' }),
      });
      assert.equal(pasteRes.status, 200);
      const pasted = (await pasteRes.json()) as { sheet: { revision: number } };
      assert.equal(pasted.sheet.revision, 3);

      // Tickmark set + remove
      const tickRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/tickmarks', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 3, cell: 'B6', tier: 'preparer', symbol: '✓' }),
      });
      assert.equal(tickRes.status, 200);
      const untickRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/tickmarks', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 4, cell: 'B6', tier: 'preparer', remove: true }),
      });
      assert.equal(untickRes.status, 200);

      // Review note add + clear
      const noteRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/notes', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 5, cell: 'B6', text: 'Tied to bank statement' }),
      });
      assert.equal(noteRes.status, 200);
      const noted = (await noteRes.json()) as { sheet: { revision: number; review: { notes: { noteId: string }[] } } };
      const noteId = noted.sheet.review.notes[0]!.noteId;

      const clearRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/notes/' + noteId + '/clear', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 6 }),
      });
      assert.equal(clearRes.status, 200);

      // Partner sign-off requires preparer then reviewer, then locks the sheet
      const uiStore = loadStore(dir);
      const uiCtx = { dataDir: dir, seat, store: uiStore };
      const loadedForSign = loadSheet(uiCtx, 'acme', wpRef);
      const preparerSeat: SeatAclContext = { seatId: 'prep-ui', role: 'preparer', allowedClientIds: ['acme'] };
      const reviewerSeat: SeatAclContext = { seatId: 'rev-ui', role: 'reviewer', allowedClientIds: ['acme'] };
      const prepSigned = applySheetSignOff(loadedForSign.sheet, preparerSeat, { tier: 'preparer', sheetSha256: loadedForSign.sha256 });
      const afterPrep = saveSheet({ ...uiCtx, seat: preparerSeat }, 'acme', prepSigned, {
        expectedRevision: loadedForSign.sheet.revision, auditAction: 'SHEET_SIGNED_OFF',
      });
      const revSigned = applySheetSignOff(afterPrep.sheet, reviewerSeat, { tier: 'reviewer', sheetSha256: afterPrep.sha256 });
      const afterRev = saveSheet({ ...uiCtx, seat: reviewerSeat }, 'acme', revSigned, {
        expectedRevision: afterPrep.sheet.revision, auditAction: 'SHEET_SIGNED_OFF',
      });
      const signRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/signoff', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: afterRev.sheet.revision, tier: 'partner' }),
      });
      assert.equal(signRes.status, 200);
      const signed = (await signRes.json()) as { locked: boolean; sheet: { revision: number } };
      assert.equal(signed.locked, true);

      const lockedEdit = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/cells', {
        method: 'PATCH',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: signed.sheet.revision, cells: { B3: { input: '999' } } }),
      });
      assert.equal(lockedEdit.status, 409);

      // Unlock sheet
      const unlockRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/unlock', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: signed.sheet.revision }),
      });
      assert.equal(unlockRes.status, 200);
      const unlocked = (await unlockRes.json()) as { locked: boolean; sheet: { revision: number } };
      assert.equal(unlocked.locked, false);

      // Save as Firm Template -> strips numeric values -> clone into new sheet
      const tplSave = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/save-template', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ templateId: 'firm-cash-v1' }),
      });
      assert.equal(tplSave.status, 200);
      const savedTpl = (await tplSave.json()) as { template: { cells: Record<string, { input: string; kind: string }> } };
      assert.equal(savedTpl.template.cells['B3']?.input, '');
      assert.equal(savedTpl.template.cells['B3']?.kind, 'blank');

      const tplList = await fetch(srv.url + '/api/sheets/templates');
      const tplData = (await tplList.json()) as { starterTemplates: unknown[]; firmTemplates: { templateId: string }[] };
      assert.equal(tplData.starterTemplates.length, 6);
      assert.equal(tplData.firmTemplates.some((t) => t.templateId === 'firm-cash-v1'), true);

      const clonedRes = await fetch(srv.url + '/api/clients/acme/sheets', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ templateId: 'firm-cash-v1', title: 'Q4 Cash Recon Clone' }),
      });
      assert.equal(clonedRes.status, 201);

      // Export CSV (clean numbers default + opt-in formulas) and Import CSV
      const csvClean = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/export.csv');
      assert.equal(csvClean.status, 200);
      assert.ok((await csvClean.text()).includes('12500'));

      const csvFormulas = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/export.csv?formulas=1&unsafeKeepFormulas=1');
      assert.equal(csvFormulas.status, 200);
      assert.ok((await csvFormulas.text()).includes('=B3+B4-B5'));

      const impRes = await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/import-csv', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: unlocked.sheet.revision, text: 'Item,Amount\nCash,100\nTotal,=SUM(B2:B2)' }),
      });
      assert.equal(impRes.status, 200);
    } finally {
      await srv.close();
      cleanup();
    }
  });

  it('enforces Client ACL & RBAC isolation over HTTP (403) and escapes XSS payloads in Grid & Print HTML (WP-CS-05)', async () => {
    const { dir, cleanup } = makeWorkspace();
    const partnerSeat: SeatAclContext = { seatId: 'partner-1', role: 'partner', allowedClientIds: ['acme'] };
    const srv = await startWorkpapersServer({ dataDir: dir, port: 0, seat: partnerSeat });
    const jsonHdr = { 'Content-Type': 'application/json', Origin: srv.url, 'Sec-Fetch-Site': 'same-origin' };
    try {
      // Cross-client ACL isolation -> 403
      const forbiddenClient = await fetch(srv.url + '/api/clients/beta/sheets');
      assert.equal(forbiddenClient.status, 403);

      // Create sheet with XSS payloads in title, cell value, and review note
      const xssTitle = '<script>alert(1)<b & Prep';
      const createRes = await fetch(srv.url + '/api/clients/acme/sheets', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ title: xssTitle, periodEnd: '2026-12-31' }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { sheet: { wpRef: string } };
      const wpRef = created.sheet.wpRef;

      await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/cells', {
        method: 'PATCH',
        headers: jsonHdr,
        body: JSON.stringify({
          expectedRevision: 1,
          cells: {
            A1: { input: '<img src=x onerror=alert(1)>' },
            B1: { input: '1234.56', format: 'currency', decimals: 2, borderBottom: 'double', bold: true },
            B2: { input: '-50.25', format: 'currency', decimals: 2, borderBottom: 'single' },
            B3: { input: '0.15', format: 'percent', decimals: 1 },
            B4: { input: '42', format: 'number', decimals: 2 },
            B5: { input: '=1/0' },
          },
        }),
      });
      await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/tickmarks', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 2, cell: 'B1', tier: 'partner', symbol: '<b>P</b>' }),
      });
      await fetch(srv.url + '/api/clients/acme/sheets/' + wpRef + '/notes', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ expectedRevision: 3, cell: 'A1', text: '</script><svg onload=alert(1)>' }),
      });

      // Grid HTML must escape all XSS payloads in HTML and inline JSON
      const gridRes = await fetch(srv.url + '/sheets/acme/' + wpRef);
      assert.equal(gridRes.status, 200);
      const gridHtml = await gridRes.text();
      assert.ok(!gridHtml.includes('<script>alert'));
      assert.ok(!gridHtml.includes('<img src=x'));
      assert.ok(!gridHtml.includes('</script><svg'));
      assert.ok(gridHtml.includes('&lt;script&gt;alert'));
      assert.ok(gridHtml.includes('/sheets/grid.js'));

      // Print HTML must render clean @media print workpaper with escaped XSS
      const printRes = await fetch(srv.url + '/sheets/acme/' + wpRef + '/print');
      assert.equal(printRes.status, 200);
      const printHtml = await printRes.text();
      assert.ok(printHtml.includes('@media print'));
      assert.ok(printHtml.includes('window.print()'));
      assert.ok(printHtml.includes('Preparer Sign-Off'));
      assert.ok(printHtml.includes('Reviewer Sign-Off'));
      assert.ok(printHtml.includes('Partner Sign-Off'));
      assert.ok(printHtml.includes('Review Notes Appendix'));
      assert.ok(!printHtml.includes('<script>alert'));
      assert.ok(!printHtml.includes('<img src=x'));
      assert.ok(!printHtml.includes('<svg onload'));
      assert.ok(!printHtml.includes('<b>P'));
      assert.ok(printHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
      assert.ok(printHtml.includes('$1,234.56'));
      assert.ok(printHtml.includes('($50.25)'));
      assert.ok(printHtml.includes('15.0%'));
      assert.ok(printHtml.includes('#DIV/0!'));

      // Non-existent sheet -> 404
      const missingRes = await fetch(srv.url + '/api/clients/acme/sheets/WP-CUST-99');
      assert.equal(missingRes.status, 404);
    } finally {
      await srv.close();
      cleanup();
    }
  });

  it('enforces viewer RBAC read-only restriction over HTTP (403 on mutations)', async () => {
    const { dir, cleanup } = makeWorkspace();
    const viewerSeat: SeatAclContext = { seatId: 'viewer-1', role: 'viewer', allowedClientIds: ['acme'] };
    const srv = await startWorkpapersServer({ dataDir: dir, port: 0, seat: viewerSeat });
    const jsonHdr = { 'Content-Type': 'application/json', Origin: srv.url, 'Sec-Fetch-Site': 'same-origin' };
    try {
      const createBlocked = await fetch(srv.url + '/api/clients/acme/sheets', {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ title: 'Viewer Cannot Create' }),
      });
      assert.equal(createBlocked.status, 403);
    } finally {
      await srv.close();
      cleanup();
    }
  });
});
