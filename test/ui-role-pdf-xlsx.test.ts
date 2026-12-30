import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdUi, stopActiveUiServer } from '../src/cli/ui-launch.ts';
import { parseUiSeatFromFlags } from '../src/cli/ui-seat.ts';
import { runCli } from '../src/cli/main.ts';
import { extractPdfText } from '../src/domain/pdf-text.ts';
import { initStore } from '../src/index.ts';
import { writeXlsxWorkbook } from '../src/domain/sheets/io/xlsx-writer.ts';
import type { CustomSheet } from '../src/domain/sheets/types.ts';

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function textPdf(lines: readonly string[]): Buffer {
  const content = lines.map((line, index) => `BT /F1 12 Tf 20 ${120 - index * 16} Td (${line}) Tj ET`).join('\n');
  const stream = `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    stream,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.1\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(body.length);
    body += `${String(i + 1)} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function scannedPdf(): Buffer {
  return Buffer.from('%PDF-1.1\n1 0 obj<< /Type /Catalog >>endobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1');
}

function tbWorkbook(): Buffer {
  const sheet: CustomSheet = {
    schemaVersion: '1.0',
    kind: 'sovereign.workpapers.custom-sheet',
    wpRef: 'WP-CUST-01',
    clientId: 'tmp',
    title: 'TB',
    periodEnd: '2026-12-31',
    revision: 1,
    grid: { rowCount: 60, colCount: 16, frozenRows: 1, frozenCols: 0 },
    cells: {
      A1: { input: 'account_code', kind: 'text' },
      B1: { input: 'account_name', kind: 'text' },
      C1: { input: 'debit', kind: 'text' },
      D1: { input: 'credit', kind: 'text' },
      A2: { input: '1000', kind: 'text' },
      B2: { input: 'Cash', kind: 'text' },
      C2: { input: '100.00', kind: 'text' },
      D2: { input: '0.00', kind: 'text' },
      A3: { input: '3000', kind: 'text' },
      B3: { input: 'Equity', kind: 'text' },
      C3: { input: '0.00', kind: 'text' },
      D3: { input: '100.00', kind: 'text' },
    },
    columns: {},
    rows: {},
    review: { tickmarks: {}, notes: [], signOffs: {}, lockedAfterPartnerSignOff: true },
    tieBindings: [],
    ajeMappings: [],
    print: { orientation: 'portrait', paper: 'letter', fitToWidth: true, showFormulas: false, showTickmarks: true, showNotes: true, headerLines: [] },
    provenance: {
      createdBySeatId: 'local-owner',
      createdAtUtc: '2026-12-30T00:00:00.000Z',
      updatedBySeatId: 'local-owner',
      updatedAtUtc: '2026-12-30T00:00:00.000Z',
    },
  };
  return writeXlsxWorkbook(sheet, {
    targetWpRef: 'WP-CUST-01',
    values: new Map(),
    cachedResults: {},
    ties: [],
    incomplete: false,
    evalSteps: 0,
  }, {}).bytes;
}

describe('UI seat and role launch flags', () => {
  it('defaults to an unrestricted owner and honors partner, preparer, and unknown roles', async () => {
    assert.deepEqual(parseUiSeatFromFlags(new Map()), {
      seatId: 'local-owner', role: 'owner', allowedClientIds: [], unrestrictedClients: true,
    });
    assert.equal(parseUiSeatFromFlags(new Map([['role', 'partner'], ['seat', 'p1']])).unrestrictedClients, true);
    assert.deepEqual(parseUiSeatFromFlags(new Map([['role', 'preparer'], ['seat', 'prep-1']])).allowedClientIds, []);
    assert.equal(parseUiSeatFromFlags(new Map([['role', 'preparer']])).unrestrictedClients, undefined);
    assert.throws(() => parseUiSeatFromFlags(new Map([['role', 'intern']])), /Unknown role/);
    assert.equal(parseUiSeatFromFlags(new Map([['role', 'preparer'], ['all-clients', 'true']])).unrestrictedClients, true);
    assert.throws(
      () => parseUiSeatFromFlags(new Map([['role', 'preparer'], ['all-clients', 'true'], ['allowed-clients', 'acme']])),
      /not both/,
    );

    const dir = tempDir('swp-ui-role-');
    try {
      initStore(dir, 'Role Firm');
      assert.equal((await runCli(['client-add', '--dir', dir, '--name', 'Acme LLC', '--client', 'acme'])).exitCode, 0);

      const partner = await cmdUi(new Map([
        ['port', '0'], ['no-open', 'true'], ['seat', 'partner-1'], ['role', 'partner'],
      ]), dir);
      try {
        const html = await (await fetch(partner.url)).text();
        assert.ok(html.includes('id="sheets-add-client-btn"'));
        assert.ok(html.includes('Acme LLC'));
        const added = await fetch(partner.url + '/api/clients', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'Partner Client' }),
        });
        assert.equal(added.status, 201, await added.clone().text());
      } finally {
        await stopActiveUiServer();
      }

      const preparer = await cmdUi(new Map([
        ['port', '0'], ['no-open', 'true'], ['seat', 'prep-1'], ['role', 'preparer'],
      ]), dir);
      try {
        const html = await (await fetch(preparer.url)).text();
        assert.equal(html.includes('id="sheets-add-client-btn"'), false);
        assert.ok(html.includes('You do not have access to any clients'));
        assert.ok(html.includes('No clients assigned to this seat'));
        assert.equal(html.includes('Acme LLC'), false);
        const denied = await fetch(preparer.url + '/api/clients', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'Nope' }),
        });
        assert.equal(denied.status, 403);
        const listed = await (await fetch(preparer.url + '/api/clients')).json() as { clients: unknown[] };
        assert.deepEqual(listed.clients, []);
      } finally {
        await stopActiveUiServer();
      }

      const staffAll = await cmdUi(new Map([
        ['port', '0'], ['no-open', 'true'], ['seat', 'prep-all'], ['role', 'preparer'], ['all-clients', 'true'],
      ]), dir);
      try {
        const html = await (await fetch(staffAll.url)).text();
        assert.ok(html.includes('Acme LLC'));
        assert.equal(html.includes('id="sheets-add-client-btn"'), false);
        const denied = await fetch(staffAll.url + '/api/clients', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'Nope' }),
        });
        assert.equal(denied.status, 403);
      } finally {
        await stopActiveUiServer();
      }

      const both = await runCli([
        'ui', '--dir', dir, '--role', 'preparer', '--all-clients', '--allowed-clients', 'acme', '--no-open', '--port', '0',
      ]);
      assert.equal(both.exitCode, 1);
      assert.ok(both.stderr.includes('not both'));

      const unknown = await runCli(['ui', '--dir', dir, '--role', 'intern', '--no-open', '--port', '0']);
      assert.equal(unknown.exitCode, 1);
      assert.ok(unknown.stderr.includes('Unknown role'));
    } finally {
      await stopActiveUiServer();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('PDF and Excel tick-and-tie intake', () => {
  it('extracts text PDFs, rejects scans, and imports an Excel trial balance', async () => {
    const pdf = textPdf(['1000 | Cash | 100.00', 'Ending Balance 100.00']);
    assert.ok(extractPdfText(pdf).includes('Ending Balance 100.00'));
    assert.throws(() => extractPdfText(scannedPdf()), /Scanned image PDFs need OCR/);
    assert.throws(() => extractPdfText(Buffer.from('not-a-pdf')), /not a PDF/);
    assert.throws(() => extractPdfText(Buffer.alloc(10 * 1024 * 1024 + 1, 1)), /10 MiB/);

    const dir = tempDir('swp-pdf-xlsx-');
    try {
      assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);
      assert.equal((await runCli(['client-add', '--dir', dir, '--name', 'Bayou Timber Supply LLC'])).exitCode, 0);
      const started = await cmdUi(new Map([['port', '0'], ['no-open', 'true']]), dir);
      try {
        const tb = await fetch(started.url + '/api/clients/bayou-timber-supply-llc/trial-balance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
          body: tbWorkbook(),
        });
        assert.equal(tb.status, 200, await tb.clone().text());
        const tbBody = await tb.json() as { leadSheets: { section: { title: string } }[] };
        assert.ok(tbBody.leadSheets.some((row) => row.section.title === 'Cash and Cash Equivalents'));

        const tied = await fetch(started.url + '/api/clients/bayou-timber-supply-llc/tick-and-tie', {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: pdf,
        });
        assert.equal(tied.status, 200, await tied.clone().text());
        const tiedBody = await tied.json() as { reconciliation: { lines: { badge: string }[] } };
        assert.equal(tiedBody.reconciliation.lines[0]?.badge, 'TIED');

        const scanned = await fetch(started.url + '/api/clients/bayou-timber-supply-llc/tick-and-tie', {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: scannedPdf(),
        });
        assert.equal(scanned.status, 400);
        const scannedBody = await scanned.json() as { error: string };
        assert.ok(scannedBody.error.includes('OCR'));
      } finally {
        await stopActiveUiServer();
      }
    } finally {
      await stopActiveUiServer();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
