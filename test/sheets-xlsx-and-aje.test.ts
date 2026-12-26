import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { runCli } from '../src/cli/main.ts';
import { initStore, loadStore, saveStore, setClientBooks } from '../src/domain/index.ts';
import {
  buildSheetAje,
  createSheet,
  exportSheetAje,
  loadSheet,
  readXlsxWorkbook,
  listSheets,
  normalizeAjeMapping,
  readBoundedBytes,
  readZipEntries,
  removeAjeMapping,
  shiftFormulaRefs,
  upsertAjeMapping,
  writeBytesAtomic,
  recalcWorkbook,
  saveSheet,
  writeXlsxWorkbook,
  type AjeMapping,
  type CustomSheet,
} from '../src/domain/sheets/index.ts';
import { WorkpapersError } from '../src/core/index.ts';
import type { SeatAclContext } from '../src/module-contract/index.ts';
import { startWorkpapersServer } from '../src/ui/index.ts';

const ownerSeat: SeatAclContext = { seatId: 'owner1', role: 'owner', allowedClientIds: ['acme', 'beta'] };

function makeWorkspace(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'swp-p3-'));
  initStore(dir, 'Castille & Partners CPA');
  const store = loadStore(dir);
  store.clients.push({ clientId: 'acme', displayName: 'Acme LLC' }, { clientId: 'beta', displayName: 'Beta Corp' });
  const updated = setClientBooks(store, 'acme', {
    trialBalance: [{ accountCode: '1410', accountName: 'Prepaid Expenses', balanceCents: 500000 }],
    materialityCents: 100,
  });
  saveStore(dir, updated);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function access(dir: string, seat: SeatAclContext = ownerSeat) {
  return { dataDir: dir, seat, store: loadStore(dir) };
}

interface RawEntry {
  name: string;
  data: Buffer;
  store?: boolean;
  flags?: number;
  declaredRaw?: number;
  method?: number;
}

function craftZip(entries: readonly RawEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const comp = e.store ? e.data : deflateRawSync(e.data);
    const rawSize = e.declaredRaw ?? e.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(e.flags ?? 0, 6);
    lh.writeUInt16LE(e.method ?? (e.store ? 0 : 8), 8);
    lh.writeUInt32LE(crc32(e.data), 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(rawSize, 22);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(e.flags ?? 0, 8);
    ch.writeUInt16LE(e.method ?? (e.store ? 0 : 8), 10);
    ch.writeUInt32LE(crc32(e.data), 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(rawSize, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, comp);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function minimalParts(sheetXml: string, extra: RawEntry[] = []): RawEntry[] {
  return [
    { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml) },
    ...extra,
  ];
}


function seedSheet(dir: string): CustomSheet {
  const ctx = access(dir);
  createSheet(ctx, {
    clientId: 'acme',
    title: 'Prepaids',
    periodEnd: '2026-12-31',
    cells: {
      A1: { input: 'Prepaid <&> "schedule"', kind: 'text', bold: true },
      B2: { input: '100.25', kind: 'number', format: 'currency' },
      B3: { input: '250.10', kind: 'number', format: 'currency' },
      B4: { input: '=SUM(B2:B3)', kind: 'formula', format: 'currency', borderBottom: 'double' },
      C4: { input: '=TB("1410")', kind: 'formula', format: 'currency' },
      D4: { input: '=B4-C4', kind: 'formula' },
      E4: { input: '=VLOOKUP(A1,B2:B3,1)', kind: 'formula' },
      F1: { input: '=1+1', kind: 'text' },
      G1: { input: 'TRUE', kind: 'boolean' },
    },
  });
  return loadSheet(access(dir), 'acme', 'WP-CUST-01').sheet;
}

describe('Phase 3: .xlsx round trip', () => {
  it('writes and reads back formulas, values, formats, text, and Sovereign lineage comments', () => {
    const ws = makeWorkspace();
    try {
      const sheet = seedSheet(ws.dir);
      const evaluated = recalcWorkbook(access(ws.dir), 'acme', 'WP-CUST-01');
      const out = writeXlsxWorkbook(sheet, evaluated);
      assert.equal(out.sovereignValueCells, 1);
      const entries = readZipEntries(out.bytes);
      const sheetXml = entries.get('xl/worksheets/sheet1.xml')!.toString('utf8');
      assert.match(sheetXml, /<f>SUM\(B2:B3\)<\/f><v>350\.35<\/v>/);
      assert.match(sheetXml, /<c r="C4"[^>]*><v>5000<\/v><\/c>/);
      assert.doesNotMatch(sheetXml, /<f>TB/);
      assert.match(sheetXml, /t="inlineStr"><is><t xml:space="preserve">=1\+1</);
      const comments = entries.get('xl/comments1.xml')!.toString('utf8');
      assert.match(comments, /Sovereign formula: =TB\(&quot;1410&quot;\)/);
      const back = readXlsxWorkbook(out.bytes);
      const cells = back.sheets[0]!.cells;
      assert.equal(back.sheets[0]!.title, 'Prepaids');
      assert.equal(cells['B4']!.input, '=SUM(B2:B3)');
      assert.equal(cells['B4']!.format, 'currency');
      assert.equal(cells['C4']!.input, '=TB("1410")');
      assert.equal(cells['C4']!.kind, 'formula');
      assert.equal(cells['D4']!.input, '=B4-C4');
      assert.equal(cells['A1']!.input, 'Prepaid <&> "schedule"');
      assert.equal(cells['F1']!.kind, 'text');
      assert.equal(cells['G1']!.input, 'TRUE');
      assert.equal(cells['B2']!.input, '100.25');
      assert.deepEqual(back.report.unsupportedFunctions, ['Prepaids!E4 VLOOKUP']);
      const again = writeXlsxWorkbook(sheet, evaluated);
      assert.deepEqual(again.bytes, out.bytes);
    } finally {
      ws.cleanup();
    }
  });

  it('keep-sovereign-formulas mode writes the Sovereign formula itself', () => {
    const ws = makeWorkspace();
    try {
      const sheet = seedSheet(ws.dir);
      const out = writeXlsxWorkbook(sheet, recalcWorkbook(access(ws.dir), 'acme', 'WP-CUST-01'), { keepSovereignFormulas: true });
      assert.equal(out.sovereignValueCells, 0);
      assert.match(readZipEntries(out.bytes).get('xl/worksheets/sheet1.xml')!.toString('utf8'), /<f>TB\(&quot;1410&quot;\)<\/f>/);
    } finally {
      ws.cleanup();
    }
  });

  it('reads shared strings, shared formulas, booleans, errors, inline strings, and LibreOffice output', () => {
    const sheetXml =
      '<worksheet><cols><col min="1" max="2" width="20" hidden="1"/></cols><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><r><t>Rich</t></r><r><t> Text</t></r></is></c><c r="C1" t="b"><v>0</v></c></row>' +
      '<row r="2"><c r="A2"><f t="shared" ref="A2:A3" si="0">B2*2+$C$1</f><v>4</v></c><c r="B2"><v>2</v></c><c r="C1x"/></row>' +
      '<row r="3"><c r="A3"><f t="shared" si="0"/><v>6</v></c><c r="B3" t="e"><v>#DIV/0!</v></c><c r="C3" t="str"><f>A1&amp;"x"</f><v>Sx</v></c></row>' +
      '<row r="4"><c r="B4"><v>1.5E2</v></c><c r="C4" s="1"><v>45000</v></c></row>' +
      '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells><conditionalFormatting sqref="A1"/></worksheet>';
    const zip = craftZip(minimalParts(sheetXml, [
      { name: 'xl/sharedStrings.xml', data: Buffer.from('<sst><si><t>Hello &amp; &#65;&#x42;</t><rPh sb="0"><t>ignored</t></rPh></si></sst>') },
      { name: 'xl/styles.xml', data: Buffer.from('<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>') },
      { name: 'xl/vbaProject.bin', data: Buffer.from('macro') },
    ]));
    const res = readXlsxWorkbook(zip);
    const cells = res.sheets[0]!.cells;
    assert.equal(cells['A1']!.input, 'Hello & AB');
    assert.equal(cells['B1']!.input, 'Rich Text');
    assert.equal(cells['C1']!.input, 'FALSE');
    assert.equal(cells['A2']!.input, '=B2*2+$C$1');
    assert.equal(cells['A3']!.input, '=B3*2+$C$1');
    assert.equal(cells['B3']!.input, '#DIV/0!');
    assert.equal(cells['C3']!.input, '=A1&"x"');
    assert.equal(cells['B4']!.input, '150');
    assert.equal(cells['C4']!.input, '2023-03-15');
    assert.equal(cells['C4']!.format, 'date');
    assert.deepEqual(res.sheets[0]!.mergedCells, ['A1:B1']);
    assert.equal(res.sheets[0]!.columns['A']!.hidden, true);
    assert.ok(res.report.warnings.some((w) => w.includes('VBA')));
    assert.ok(res.report.warnings.some((w) => w.includes('Conditional')));
  });
});

describe('Phase 3: hostile .xlsx archives (WP-CS-17)', () => {
  const okSheet = '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>';

  it('rejects zip bombs by compression ratio and declared size', () => {
    const bomb = craftZip(minimalParts(okSheet, [{ name: 'xl/bomb.xml', data: Buffer.alloc(5 * 1024 * 1024) }]));
    assert.throws(() => { readXlsxWorkbook(bomb); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const lying = craftZip(minimalParts(okSheet, [{ name: 'xl/lie.xml', data: Buffer.alloc(2 * 1024 * 1024), declaredRaw: 10 }]));
    assert.throws(() => { readXlsxWorkbook(lying); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
  });

  it('rejects zip-slip paths, absolute paths, backslashes, and drive letters', () => {
    for (const name of ['../evil.xml', 'xl/../../evil.xml', '/etc/passwd', 'C:/evil.xml', 'xl\\evil.xml']) {
      const zip = craftZip(minimalParts(okSheet, [{ name, data: Buffer.from('x') }]));
      assert.throws(() => { readXlsxWorkbook(zip); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    }
  });

  it('rejects DOCTYPE/ENTITY declarations (XXE / billion laughs) and deep XML nesting', () => {
    const xxe = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "AAAA"><!ENTITY b "&a;&a;&a;">]><worksheet><sheetData/></worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(xxe))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const ext = '<!DOCTYPE foo SYSTEM "file:///etc/passwd"><worksheet/>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(ext))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const deep = '<worksheet>' + '<x>'.repeat(80) + '</x>'.repeat(80) + '</worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(deep))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const unknownEntity = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row></sheetData></worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(unknownEntity))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
  });

  it('fails closed on corrupt, truncated, encrypted, ZIP64, duplicate, and non-zip input', () => {
    const good = craftZip(minimalParts(okSheet));
    assert.throws(() => { readXlsxWorkbook(good.subarray(0, good.length - 10)); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(Buffer.from('not a zip at all, just text')); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(okSheet, [{ name: 'xl/e.xml', data: Buffer.from('x'), flags: 1 }]))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(craftZip([...minimalParts(okSheet), { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(okSheet) }])); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(okSheet, [{ name: 'xl/m.xml', data: Buffer.from('x'), method: 12 }]))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const corrupt = Buffer.from(good);
    const idx = corrupt.indexOf(Buffer.from('sheetData'));
    corrupt[idx + 2] = (corrupt[idx + 2] ?? 0) ^ 0xff;
    assert.throws(() => { readXlsxWorkbook(corrupt); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const zip64 = Buffer.from(good);
    zip64.writeUInt16LE(0xffff, zip64.length - 22 + 10);
    assert.throws(() => { readXlsxWorkbook(zip64); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const tooMany = craftZip(Array.from({ length: 2001 }, (_, i) => ({ name: 'f' + String(i), data: Buffer.from('x'), store: true })));
    assert.throws(() => { readXlsxWorkbook(tooMany); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(Buffer.alloc(20 * 1024 * 1024 + 1)); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'FILE_TOO_LARGE');
  });

  it('rejects malformed worksheet structures and missing parts', () => {
    assert.throws(() => { readXlsxWorkbook(craftZip([{ name: 'a.xml', data: Buffer.from('<a/>') }])); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const mismatch = '<worksheet></sheetData></worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(mismatch))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const badShared = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>9</v></c></row></sheetData></worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(badShared))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const orphanShared = '<worksheet><sheetData><row r="1"><c r="A1"><f t="shared" si="4"/></c></row></sheetData></worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(orphanShared))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const badNum = '<worksheet><sheetData><row r="1"><c r="A1"><v>abc</v></c></row></sheetData></worksheet>';
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(badNum))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    const noSheets = craftZip([{ name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') }]);
    assert.throws(() => { readXlsxWorkbook(noSheets); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
  });
});

function mapping(over: Partial<AjeMapping> = {}): AjeMapping {
  return {
    mappingId: 'm1',
    amountCell: 'D4',
    debitAccountCode: '6600',
    debitAccountName: 'Insurance Expense',
    creditAccountCode: '1410',
    creditAccountName: 'Prepaid Expenses',
    memo: 'Amortize prepaid',
    whenNegative: 'swap',
    ...over,
  };
}

function withMappings(dir: string, mappings: AjeMapping[]): CustomSheet {
  const loaded = loadSheet(access(dir), 'acme', 'WP-CUST-01');
  return saveSheet(access(dir), 'acme', { ...loaded.sheet, ajeMappings: mappings }, loaded.sheet.revision).sheet;
}

describe('Phase 3: balanced AJE export mapping (WP-CS-15)', () => {
  it('exports balanced deterministic AJEs with wpRef, handles negative swap/skip, immaterial skips', () => {
    const ws = makeWorkspace();
    try {
      seedSheet(ws.dir);
      // D4 = B4 - C4 = 350.35 - 5000 = -4649.65 -> swap flips Dr/Cr
      withMappings(ws.dir, [mapping(), mapping({ mappingId: 'm2', amountCell: 'B4', whenNegative: 'skip' })]);
      const first = exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01');
      assert.equal(first.aje.schema, 'sovereign.accounting.aje.v1');
      assert.equal(first.aje.workpaperRef, 'WP-CUST-01');
      assert.equal(first.aje.totalDebitCents, first.aje.totalCreditCents);
      assert.equal(first.aje.lines[0]!.accountCode, '1410');
      assert.equal(first.aje.lines[0]!.debitCents, 464965);
      assert.equal(first.aje.lines[2]!.debitCents, 35035);
      assert.match(first.aje.idempotencyKey, /^aje-sheet-[0-9a-f]{16}$/);
      const second = exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01');
      assert.equal(second.aje.idempotencyKey, first.aje.idempotencyKey);
      assert.deepEqual(JSON.parse(readFileSync(first.filePath, 'utf8')), first.aje);
      const log = loadStore(ws.dir).auditLog;
      assert.equal(log.filter((e) => e.action === 'SHEET_AJE_EXPORTED').length, 2);

      withMappings(ws.dir, [mapping({ mappingId: 'neg', whenNegative: 'skip' }), mapping({ mappingId: 'b4', amountCell: 'B4' })]);
      const skipped = exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01');
      assert.deepEqual(skipped.skipped, ['neg: negative skipped']);
      assert.equal(skipped.aje.lines.length, 2);
    } finally {
      ws.cleanup();
    }
  });

  it('rejects error amounts, negative-as-error, missing mappings, and enforces export_aje role + ACL', () => {
    const ws = makeWorkspace();
    try {
      seedSheet(ws.dir);
      assert.throws(() => { exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      withMappings(ws.dir, [mapping({ amountCell: 'E4' })]);
      assert.throws(() => { exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      withMappings(ws.dir, [mapping({ whenNegative: 'error' })]);
      assert.throws(() => { exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      withMappings(ws.dir, [mapping({ debitAccountCode: '' })]);
      assert.throws(() => { exportSheetAje(access(ws.dir), 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      withMappings(ws.dir, [mapping()]);
      for (const role of ['preparer', 'reviewer', 'viewer'] as const) {
        assert.throws(() => { exportSheetAje(access(ws.dir, { seatId: 's', role, allowedClientIds: ['acme'] }), 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'UNAUTHORIZED');
      }
      assert.throws(() => { exportSheetAje(access(ws.dir, { seatId: 's', role: 'owner', allowedClientIds: ['beta'] }), 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'ACL_DENIED');
      const sheet = loadSheet(access(ws.dir), 'acme', 'WP-CUST-01').sheet;
      const evaluated = recalcWorkbook(access(ws.dir), 'acme', 'WP-CUST-01');
      const built = buildSheetAje('acme', sheet, evaluated, 0);
      assert.equal(built.aje.totalDebitCents, built.aje.totalCreditCents);
    } finally {
      ws.cleanup();
    }
  });
});

interface HttpResult {
  status: number;
  body: Buffer;
  headers: Record<string, string | string[] | undefined>;
}

function rawRequest(
  baseUrl: string,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: Buffer | string } = {},
): Promise<HttpResult> {
  const parsed = new URL(path, baseUrl);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: '127.0.0.1', port: Number(parsed.port), path: parsed.pathname + parsed.search, method: options.method ?? 'GET', headers: options.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers }); });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('Phase 3: CLI xlsx + AJE commands', () => {
  it('round-trips through sheet-export-xlsx / sheet-import-xlsx and exports AJE via CLI', async () => {
    const ws = makeWorkspace();
    try {
      seedSheet(ws.dir);
      const base = ['--dir', ws.dir, '--seat', 'owner1', '--allowed-clients', 'acme,beta', '--client', 'acme'];
      const outPath = join(ws.dir, 'out.xlsx');
      const exp = await runCli(['sheet-export-xlsx', ...base, '--ref', 'WP-CUST-01', '--out', outPath]);
      assert.equal(exp.exitCode, 0);
      const imp = await runCli(['sheet-import-xlsx', ...base, '--file', outPath]);
      assert.equal(imp.exitCode, 0);
      const imported = loadSheet(access(ws.dir), 'acme', 'WP-CUST-02').sheet;
      assert.equal(imported.cells['C4']!.input, '=TB("1410")');
      assert.equal(imported.cells['B4']!.input, '=SUM(B2:B3)');
      assert.equal(imported.provenance.importedFrom?.format, 'xlsx');
      assert.equal(imported.title, 'Prepaids (2)');
      const rep = await runCli(['sheet-import-xlsx', ...base, '--file', outPath, '--replace', 'WP-CUST-01', '--expected-revision', '1']);
      assert.equal(rep.exitCode, 0);
      withMappings(ws.dir, [mapping({ amountCell: 'B4' })]);
      const ajeOut = join(ws.dir, 'aje.json');
      const aje = await runCli(['sheet-export-aje', ...base, '--ref', 'WP-CUST-01', '--out', ajeOut]);
      assert.equal(aje.exitCode, 0);
      const parsed = JSON.parse(readFileSync(ajeOut, 'utf8')) as { totalDebitCents: number; totalCreditCents: number };
      assert.equal(parsed.totalDebitCents, 35035);
      assert.equal(parsed.totalCreditCents, 35035);
      const denied = await runCli(['sheet-export-aje', '--dir', ws.dir, '--seat', 'p1', '--role', 'preparer', '--allowed-clients', 'acme', '--client', 'acme', '--ref', 'WP-CUST-01']);
      assert.notEqual(denied.exitCode, 0);
      const bad = join(ws.dir, 'bad.xlsx');
      writeFileSync(bad, 'garbage');
      assert.notEqual((await runCli(['sheet-import-xlsx', ...base, '--file', bad])).exitCode, 0);
    } finally {
      ws.cleanup();
    }
  });
});

describe('Phase 3: loopback HTTP xlsx upload/download and AJE endpoints', () => {
  it('uploads binary xlsx, downloads xlsx, maps and exports AJE, and blocks CSRF/ACL/oversize/content-type abuse', async () => {
    const ws = makeWorkspace();
    const srv = await startWorkpapersServer({ dataDir: ws.dir, port: 0, seat: ownerSeat });
    try {
      const sheet = seedSheet(ws.dir);
      const xlsx = writeXlsxWorkbook(sheet, recalcWorkbook(access(ws.dir), 'acme', 'WP-CUST-01')).bytes;
      const dl = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/export.xlsx');
      assert.equal(dl.status, 200);
      assert.equal(dl.headers['content-type'], XLSX_TYPE);
      assert.equal(readXlsxWorkbook(dl.body).sheets[0]!.cells['B4']!.input, '=SUM(B2:B3)');

      const up = await rawRequest(srv.url, '/api/clients/acme/sheets/import-xlsx?title=Uploaded', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE }, body: xlsx });
      assert.equal(up.status, 201, up.body.toString());
      assert.equal((JSON.parse(up.body.toString()) as { sheets: { title: string }[] }).sheets[0]!.title, 'Uploaded');

      const repl = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/import-xlsx?expectedRevision=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: xlsx });
      assert.equal(repl.status, 200, repl.body.toString());

      const foreignOrigin = await rawRequest(srv.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE, Origin: 'http://evil.example' }, body: xlsx });
      assert.equal(foreignOrigin.status, 403);
      const foreignHost = await rawRequest(srv.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE, Host: 'evil.example' }, body: xlsx });
      assert.equal(foreignHost.status, 403);
      const jsonType = await rawRequest(srv.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: xlsx });
      assert.equal(jsonType.status, 403);
      const textType = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/import-xlsx?expectedRevision=2', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: xlsx });
      assert.equal(textType.status, 403);
      const huge = await rawRequest(srv.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE }, body: Buffer.alloc(20 * 1024 * 1024 + 10) });
      assert.equal(huge.status, 413);
      const corrupt = await rawRequest(srv.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE }, body: Buffer.from('PK garbage') });
      assert.equal(corrupt.status, 400);
      const acl = await rawRequest(srv.url, '/api/clients/../sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE }, body: xlsx });
      assert.ok(acl.status >= 400);

      const current = loadSheet(access(ws.dir), 'acme', 'WP-CUST-01').sheet;
      const map = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/aje-mappings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: current.revision, mapping: { amountCell: 'B4', debitAccountCode: '6600', creditAccountCode: '1410', memo: 'amort' } }),
      });
      assert.equal(map.status, 200, map.body.toString());
      const badMap = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/aje-mappings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: current.revision + 1, mapping: { amountCell: 'B4', debitAccountCode: '', creditAccountCode: '1410' } }),
      });
      assert.equal(badMap.status, 400);
      const aje = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/export-aje', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(aje.status, 200, aje.body.toString());
      const ajeBody = JSON.parse(aje.body.toString()) as { aje: { totalDebitCents: number; totalCreditCents: number; workpaperRef: string } };
      assert.equal(ajeBody.aje.totalDebitCents, 35035);
      assert.equal(ajeBody.aje.totalCreditCents, 35035);
      const ajeCsrf = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/export-aje', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' });
      assert.equal(ajeCsrf.status, 403);
      const afterMap = loadSheet(access(ws.dir), 'acme', 'WP-CUST-01').sheet;
      const rm = await rawRequest(srv.url, '/api/clients/acme/sheets/WP-CUST-01/aje-mappings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: afterMap.revision, removeMappingId: afterMap.ajeMappings[0]!.mappingId }),
      });
      assert.equal(rm.status, 200);
      const page = await rawRequest(srv.url, '/sheets/acme/WP-CUST-01');
      const html = page.body.toString();
      assert.match(html, /Import \.xlsx/);
      assert.match(html, /Export \.xlsx/);
      assert.match(html, /Export AJE/);
      assert.match(html, /Map to AJE Line/);
      const js = await rawRequest(srv.url, '/sheets/grid.js');
      assert.match(js.body.toString(), /import-xlsx/);
    } finally {
      await srv.close();
      ws.cleanup();
    }
  });

  it('denies binary upload for viewers and ACL-excluded clients, and AJE export for preparers', async () => {
    const ws = makeWorkspace();
    const viewer = await startWorkpapersServer({ dataDir: ws.dir, port: 0, seat: { seatId: 'v', role: 'viewer', allowedClientIds: ['acme'] } });
    const outsider = await startWorkpapersServer({ dataDir: ws.dir, port: 0, seat: { seatId: 'o', role: 'owner', allowedClientIds: ['beta'] } });
    const preparer = await startWorkpapersServer({ dataDir: ws.dir, port: 0, seat: { seatId: 'p', role: 'preparer', allowedClientIds: ['acme'] } });
    try {
      const sheet = seedSheet(ws.dir);
      const xlsx = writeXlsxWorkbook(sheet, recalcWorkbook(access(ws.dir), 'acme', 'WP-CUST-01')).bytes;
      const v = await rawRequest(viewer.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE }, body: xlsx });
      assert.equal(v.status, 403);
      const o = await rawRequest(outsider.url, '/api/clients/acme/sheets/import-xlsx', { method: 'POST', headers: { 'Content-Type': XLSX_TYPE }, body: xlsx });
      assert.equal(o.status, 403);
      const od = await rawRequest(outsider.url, '/api/clients/acme/sheets/WP-CUST-01/export.xlsx');
      assert.equal(od.status, 403);
      const p = await rawRequest(preparer.url, '/api/clients/acme/sheets/WP-CUST-01/export-aje', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(p.status, 403);
      const pv = await rawRequest(viewer.url, '/sheets/acme/WP-CUST-01');
      assert.match(pv.body.toString(), /id="btn-export-aje" type="button" disabled/);
    } finally {
      await viewer.close();
      await outsider.close();
      await preparer.close();
      ws.cleanup();
    }
  });
});

describe('Phase 3: edge branches across xlsx reader/writer, bytes IO, and AJE mapping', () => {
  it('reads a real LibreOffice-produced .xlsx (shared strings + formula)', () => {
    const lo = Buffer.from(LO_XLSX_B64, 'base64');
    const res = readXlsxWorkbook(lo);
    const cells = res.sheets[0]!.cells;
    assert.equal(cells['A1']!.input, 'Name');
    assert.equal(cells['B2']!.input, '100.25');
    assert.equal(cells['B3']!.input, '=SUM(B2)');
  });

  it('covers bytes IO guards: missing, symlink, directory, oversize, bad caps', () => {
    const ws = makeWorkspace();
    try {
      assert.throws(() => { readBoundedBytes(join(ws.dir, 'nope.xlsx')); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'NOT_FOUND');
      const real = join(ws.dir, 'real.bin');
      writeFileSync(real, 'abc');
      symlinkSync(real, join(ws.dir, 'link.bin'));
      assert.throws(() => { readBoundedBytes(join(ws.dir, 'link.bin')); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'SYMLINK_REJECTED');
      assert.throws(() => { readBoundedBytes(ws.dir); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IO_ERROR');
      assert.throws(() => { readBoundedBytes(real, 2); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'FILE_TOO_LARGE');
      assert.throws(() => { readBoundedBytes(real, 0); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      assert.throws(() => { readBoundedBytes(real, Number.NaN); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      assert.equal(readBoundedBytes(real).toString(), 'abc');
      writeBytesAtomic(join(ws.dir, 'sub', 'w.bin'), Buffer.from('xyz'));
      assert.equal(readFileSync(join(ws.dir, 'sub', 'w.bin'), 'utf8'), 'xyz');
    } finally {
      ws.cleanup();
    }
  });

  it('shifts shared-formula refs across quotes, absolute refs, functions, and off-grid refs', () => {
    assert.equal(shiftFormulaRefs('A1+"A1"+\'Sh A1\'!B2+LOG10(A1)+SUM (B1)', 2, 1), 'B3+"A1"+\'Sh A1\'!C4+LOG10(B3)+SUM (C3)');
    assert.equal(shiftFormulaRefs('"unterminated A1', 1, 0), '"unterminated A1');
    assert.equal(shiftFormulaRefs('"a""A1"&A1', 1, 0), '"a""A1"&A2');
    assert.equal(shiftFormulaRefs('A1', -5, 0), '#REF!');
    assert.equal(shiftFormulaRefs('$A$1', 3, 3), '$A$1');
    assert.equal(shiftFormulaRefs('XFE1+A1', 0, 1), '#REF!+B1');
    assert.equal(shiftFormulaRefs('Sheet1!A1', 1, 0), 'Sheet1!A2');
  });

  it('classifies custom number formats and scientific notation on import', () => {
    const styles = '<styleSheet><numFmts count="6"><numFmt numFmtId="164" formatCode="[$€-407]#,##0.00"/><numFmt numFmtId="165" formatCode="@"/><numFmt numFmtId="166" formatCode="dd-mmm"/><numFmt numFmtId="167" formatCode="\\$0.00"/><numFmt numFmtId="168" formatCode="[Red](#,##0)"/><numFmt numFmtId="169" formatCode="&quot;USD &quot;0"/></numFmts>' +
      '<cellXfs>' + [0, 164, 165, 166, 167, 168, 169, 9, 49, 44].map((n) => '<xf numFmtId="' + String(n) + '"/>').join('') + '</cellXfs></styleSheet>';
    const cellsXml = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((s, i) => '<c r="' + String.fromCharCode(65 + i) + '1" s="' + String(s) + '"><v>5</v></c>').join('');
    const sheetXml = '<worksheet><sheetData><row r="1">' + cellsXml + '<c r="A2"><v>1.5E-3</v></c><c r="B2"><v>1E3</v></c><c r="C2"><v>-2.5e+1</v></c><c r="D2" s="3"><v>0</v></c><c r="E2" s="3"><v>59</v></c><c r="F2" s="3"><v>60</v></c></row>' +
      '<row r="2" ht="30" customHeight="1"/><row r="3" hidden="true"/>' +
      '</sheetData></worksheet>';
    const res = readXlsxWorkbook(craftZip(minimalParts(sheetXml, [{ name: 'xl/styles.xml', data: Buffer.from(styles) }])));
    const c = res.sheets[0]!.cells;
    assert.equal(c['A1']!.format, 'currency');
    assert.equal(c['B1']!.format, 'text');
    assert.equal(c['C1']!.format, 'date');
    assert.equal(c['E1']!.format, 'number');
    assert.equal(c['G1']!.format, 'percent');
    assert.equal(c['I1']!.format, 'currency');
    assert.equal(c['A2']!.input, '0.0015');
    assert.equal(c['C2']!.input, '-25');
    assert.equal(c['E2']!.input, '1900-02-28');
    assert.equal(c['F2']!.input, '1900-02-28');
    assert.equal(res.sheets[0]!.rows['2']!.heightPx, 40);
    assert.equal(res.sheets[0]!.rows['3']!.hidden, true);
  });

  it('parses XML comments, CDATA, processing instructions, single-quoted attributes, and rejects malformed markup', () => {
    const xml = '<?xml version="1.0"?><!-- c --><worksheet xmlns:x="u"><sheetData><row r="1"><c r="A1" t=\'inlineStr\'><is><t><![CDATA[<raw>&]]></t></is></c></row></sheetData></worksheet>';
    const res = readXlsxWorkbook(craftZip(minimalParts(xml)));
    assert.equal(res.sheets[0]!.cells['A1']!.input, '<raw>&');
    for (const bad of ['<worksheet><!-- unterminated</worksheet>', '<worksheet><![CDATA[x</worksheet>', '<worksheet a=1/>', '<worksheet a="x/>', '<a></b>', '<worksheet', '<?pi', '']) {
      assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts(bad))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    }
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts('<w>&#0;</w>'))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
    assert.throws(() => { readXlsxWorkbook(craftZip(minimalParts('<w>&#xD800;</w>'))); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'IMPORT_REJECTED');
  });

  it('writes styled exports: alignment, borders, decimals, row heights, merged cells, errors, strings, booleans', () => {
    const ws = makeWorkspace();
    try {
      const ctx = access(ws.dir);
      createSheet(ctx, {
        clientId: 'acme',
        title: 'Styled Sheet',
        periodEnd: '2026-12-31',
        cells: {
          A1: { input: 'Label', kind: 'text', align: 'center', borderBottom: 'single', decimals: 3, format: 'number' },
          B1: { input: '0.125', kind: 'number', format: 'percent', decimals: 2 },
          C1: { input: '12', kind: 'number', format: 'number', decimals: 0 },
          D1: { input: '2026-01-31', kind: 'text', format: 'date' },
          E1: { input: 'x', kind: 'text', format: 'text' },
          A2: { input: '=1/0', kind: 'formula' },
          B2: { input: '=A1', kind: 'formula' },
          C2: { input: '=1=1', kind: 'formula' },
          D2: { input: 'FALSE', kind: 'boolean' },
          E2: { input: '', kind: 'blank', bold: true },
          A3: { input: '=TB("9999")', kind: 'formula' },
          B3: { input: 'tab\u0001char', kind: 'text' },
        },
        columns: { B: { widthPx: 140, hidden: true }, C: { format: 'currency' } },
        rows: { 2: { heightPx: 32 }, 5: { hidden: true, pageBreakBefore: true } },
      });
      const loaded = loadSheet(ctx, 'acme', 'WP-CUST-01');
      const withMerged = saveSheet(ctx, 'acme', { ...loaded.sheet, mergedCells: ['A1:B1', 'bad ref'] }, loaded.sheet.revision).sheet;
      const ticked = saveSheet(ctx, 'acme', { ...withMerged, review: { ...withMerged.review, tickmarks: { A3: [{ tier: 'reviewer', seatId: 'r', role: 'reviewer', atUtc: 'x' }], F9: [{ tier: 'partner', seatId: 'p', role: 'partner', atUtc: 'x' }] } } }, withMerged.revision).sheet;
      const out = writeXlsxWorkbook(ticked, recalcWorkbook(ctx, 'acme', 'WP-CUST-01'));
      const entries = readZipEntries(out.bytes);
      const xml = entries.get('xl/worksheets/sheet1.xml')!.toString('utf8');
      assert.match(xml, /<mergeCell ref="A1:B1"\/>/);
      assert.doesNotMatch(xml, /bad ref/);
      assert.match(xml, /<row r="5" hidden="1">/);
      assert.match(xml, /t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v>/);
      assert.match(entries.get('xl/workbook.xml')!.toString('utf8'), /name="Styled Sheet"/);
      const comments = entries.get('xl/comments1.xml')!.toString('utf8');
      assert.match(comments, /Sovereign formula: =TB\(&quot;9999&quot;\)\n\[R\]/);
      assert.match(comments, /ref="F9"[\s\S]*?\[Ptnr\]/);
      const back = readXlsxWorkbook(out.bytes).sheets[0]!;
      assert.equal(back.cells['A3']!.input, '=TB("9999")');
      assert.equal(back.cells['B2']!.input, '=A1');
      assert.equal(back.cells['C2']!.kind, 'formula');
      assert.equal(back.cells['B3']!.input, 'tabchar');
      assert.deepEqual(back.mergedCells, ['A1:B1']);
    } finally {
      ws.cleanup();
    }
  });

  it('imports multi-sheet workbooks, sanitizes titles, and rejects replace without revision', async () => {
    const ws = makeWorkspace();
    try {
      seedSheet(ws.dir);
      const wb = '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Prepaids" sheetId="1" r:id="rId1"/><sheet name="Bad[Title]:X" sheetId="2" r:id="rId2"/><sheet name="" sheetId="3" r:id="rId9"/></sheets></workbook>';
      const zip = craftZip([
        { name: 'xl/workbook.xml', data: Buffer.from(wb) },
        { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from('<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId9" Target="worksheets/x.xml" TargetMode="External"/></Relationships>') },
        { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>') },
        { name: 'xl/worksheets/sheet2.xml', data: Buffer.from('<worksheet><sheetData><row r="70"><c r="R70"><v>2</v></c></row></sheetData></worksheet>') },
        { name: 'xl/worksheets/sheet3.xml', data: Buffer.from('<worksheet><sheetData/></worksheet>') },
        { name: 'xl/charts/chart1.xml', data: Buffer.from('<c/>') },
      ]);
      const file = join(ws.dir, 'multi.xlsx');
      writeFileSync(file, zip);
      const base = ['--dir', ws.dir, '--seat', 'owner1', '--allowed-clients', 'acme', '--client', 'acme'];
      const res = await runCli(['sheet-import-xlsx', ...base, '--file', file]);
      assert.equal(res.exitCode, 0, res.stdout + res.stderr);
      const titles = listSheets(access(ws.dir), 'acme').map((s) => s.title);
      assert.deepEqual(titles, ['Prepaids', 'Prepaids (2)', 'Bad Title X', 'Imported 3']);
      const big = loadSheet(access(ws.dir), 'acme', 'WP-CUST-03').sheet;
      assert.equal(big.grid.rowCount, 70);
      assert.equal(big.grid.colCount, 18);
      assert.notEqual((await runCli(['sheet-import-xlsx', ...base, '--file', file, '--replace', 'WP-CUST-01'])).exitCode, 0);
      const keep = await runCli(['sheet-export-xlsx', ...base, '--ref', 'WP-CUST-01', '--keep-sovereign-formulas']);
      assert.equal(keep.exitCode, 0);
      assert.equal((await runCli(['sheet-aje', ...base, '--ref', 'WP-CUST-01'])).exitCode !== 0, true);
    } finally {
      ws.cleanup();
    }
  });

  it('handles AJE zero/immaterial/blank/text amounts, mapping normalization, and unbalanced guard', () => {
    const ws = makeWorkspace();
    try {
      const ctx = access(ws.dir);
      seedSheet(ws.dir);
      const loaded = loadSheet(ctx, 'acme', 'WP-CUST-01');
      saveSheet(ctx, 'acme', { ...loaded.sheet, cells: { ...loaded.sheet.cells, H1: { input: '0', kind: 'number' }, H2: { input: '0.50', kind: 'number' }, H3: { input: 'abc', kind: 'text' } } }, loaded.sheet.revision);
      withMappings(ws.dir, [
        mapping({ mappingId: 'zero', amountCell: 'H1' }),
        mapping({ mappingId: 'blank', amountCell: 'H9' }),
        mapping({ mappingId: 'imm', amountCell: 'H2' }),
        mapping({ mappingId: 'imm2', amountCell: 'H2', includeWhenImmaterial: true }),
        mapping({ mappingId: 'ok', amountCell: 'B4' }),
      ]);
      const out = exportSheetAje(ctx, 'acme', 'WP-CUST-01');
      assert.deepEqual(out.skipped, ['zero: zero amount', 'blank: zero amount', 'imm: immaterial']);
      assert.equal(out.aje.lines.length, 4);
      withMappings(ws.dir, [mapping({ amountCell: 'H3' })]);
      assert.throws(() => { exportSheetAje(ctx, 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      withMappings(ws.dir, [mapping({ amountCell: 'G1' })]);
      assert.throws(() => { exportSheetAje(ctx, 'acme', 'WP-CUST-01'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      const sheet = loadSheet(ctx, 'acme', 'WP-CUST-01').sheet;
      assert.throws(() => { normalizeAjeMapping(null, 'x'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      assert.throws(() => { normalizeAjeMapping({ amountCell: 'A1', debitAccountCode: '1', creditAccountCode: '2', whenNegative: 'bogus' }, 'x'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      assert.throws(() => { normalizeAjeMapping({ amountCell: 'A1', debitAccountCode: '1', creditAccountCode: '2', whenNegative: 'nope' }, 'x'); }, (err: unknown) => err instanceof WorkpapersError && err.code === 'INVALID_INPUT');
      const m = normalizeAjeMapping({ amountCell: 'b4', debitAccountCode: '6000', debitAccountName: 'Exp', creditAccountCode: '1410', whenNegative: 'error', mappingId: 'mm' }, 'fb');
      assert.equal(m.amountCell, 'B4');
      assert.equal(m.creditAccountName, '1410');
      const up = upsertAjeMapping(upsertAjeMapping(sheet, m), { ...m, memo: 'changed' });
      assert.equal(up.ajeMappings.filter((x) => x.mappingId === 'mm').length, 1);
      assert.equal(removeAjeMapping(up, 'mm').ajeMappings.some((x) => x.mappingId === 'mm'), false);
      assert.equal(removeAjeMapping(up, 'other').ajeMappings.length, up.ajeMappings.length);
    } finally {
      ws.cleanup();
    }
  });
});

const LO_XLSX_B64 = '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';
