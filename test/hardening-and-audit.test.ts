import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import {
  WorkpapersError,
  applyReviewNote,
  applySheetSignOff,
  assertNoBrokenXrefs,
  assertTrialBalanceBalanced,
  buildPjeSummary,
  normalizeEntryType,
  normalizePjeBasis,
  createSheet,
  detectBrokenXrefs,
  detectUnmappedTbAccounts,
  ingestSubScheduleCsv,
  ingestSubScheduleJson,
  initStore,
  listLeadSheetSections,
  loadSheet,
  parseCsv,
  parseRawDelimited,
  parseRfc4180,
  reconcileBidirectionalTieOut,
  reconcileTickAndTie,
  resolveLeadSheetSection,
  saveSheet,
  setClientBooks,
  saveStore,
  type SeatAclContext,
} from '../src/index.ts';
import { getStarterTemplate, listStarterTemplates } from '../src/domain/sheets/index.ts';
import { buildSheetDataContext } from '../src/domain/sheets/formula/sovereign-tb.ts';

function csvErr(fn: () => unknown): WorkpapersError {
  try {
    fn();
  } catch (err: unknown) {
    assert.ok(err instanceof WorkpapersError);
    return err;
  }
  throw new Error('expected CSV failure');
}

describe('Fail-closed CSV, CLI flags, TB guards, sign-off, PJE, and BROKEN_XREF', () => {
  it('parses CRLF, embedded commas, and escaped quotes, and rejects malformed CSV', () => {
    const ok = parseCsv('a,b\r\n"x,y","he said ""hi"""\n');
    assert.deepEqual(ok, [['a', 'b'], ['x,y', 'he said "hi"']]);
    const raw = parseRawDelimited('"Alpha, ""Beta""",TRUE\r\n');
    assert.equal(raw[0]?.[0], 'Alpha, "Beta"');
    assert.equal(parseRfc4180('c1\tc2', '\t')[0]?.cells[1], 'c2');

    const unclosed = csvErr(() => parseCsv('ok,1\n"unterminated,2\nnext,3'));
    assert.equal(unclosed.code, 'CSV_MALFORMED');
    assert.match(unclosed.message, /line 2/);

    const stray = csvErr(() => parseCsv('a,b"c,d'));
    assert.equal(stray.code, 'CSV_MALFORMED');
    assert.match(stray.message, /line 1/);

    const afterQuote = csvErr(() => parseCsv('"foo"bar,1'));
    assert.equal(afterQuote.code, 'CSV_MALFORMED');
  });

  it('fails closed on truncated tick-tie CSV rows and malformed numeric amounts', () => {
    assert.throws(
      () => ingestSubScheduleCsv('accountCode,description,amount\n1250,WIP\n'),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'CSV_MALFORMED' && e.message.includes('line 2'),
    );
    assert.throws(
      () => ingestSubScheduleCsv('accountCode,description,amount\n1250,WIP,NaN\n'),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_MONEY',
    );
    assert.throws(
      () => ingestSubScheduleCsv('accountCode,description,amount\n1250,WIP,Infinity\n'),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_MONEY',
    );
    const neg = ingestSubScheduleCsv('accountCode,description,amount\n1250,WIP,-12.50\n');
    assert.equal(neg.rows[0]?.amountCents, -1250);
    assert.throws(
      () => ingestSubScheduleJson(JSON.stringify([{ accountCode: '1250', description: 'WIP', amountCents: Number.NaN }])),
      WorkpapersError,
    );
    assert.throws(
      () => ingestSubScheduleJson(JSON.stringify([{ accountCode: '1250', description: 'WIP', amountCents: Number.POSITIVE_INFINITY }])),
      WorkpapersError,
    );
  });

  it('rejects unknown CLI flags and non-finite materiality values', async () => {
    const unknown = await runCli(['tick-tie', '--sub', 'x.csv', '--tb', 'tb.json', '--verbose']);
    assert.equal(unknown.exitCode, 1);
    assert.match(unknown.stderr, /Unknown flag --verbose/);

    const dir = mkdtempSync(join(tmpdir(), 'swp-hard-'));
    try {
      const sub = join(dir, 'sub.csv');
      const tb = join(dir, 'tb.json');
      writeFileSync(sub, 'accountCode,description,amount\n1250,WIP,100.00\n');
      writeFileSync(tb, JSON.stringify([
        { accountCode: '1250', accountName: 'WIP', balanceCents: 10_000 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -10_000 },
      ]));
      const nanMat = await runCli(['tick-tie', '--sub', sub, '--tb', tb, '--materiality-cents', 'NaN']);
      assert.equal(nanMat.exitCode, 1);
      const infMat = await runCli(['tick-tie', '--sub', sub, '--tb', tb, '--materiality-cents', 'Infinity']);
      assert.equal(infMat.exitCode, 1);
      const support = await runCli(['support-info', '--nope']);
      assert.equal(support.exitCode, 1);
      assert.match(support.stderr, /Unknown flag --nope/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces TB debit/credit equality and reports unmapped accounts', () => {
    const unbalanced = [{ accountCode: '1010', accountName: 'Cash', balanceCents: 100 }];
    assert.throws(() => assertTrialBalanceBalanced(unbalanced), (e: unknown) => e instanceof WorkpapersError && e.code === 'TB_UNBALANCED');
    const balanced = [
      { accountCode: '1010', accountName: 'Cash', balanceCents: 100 },
      { accountCode: '3000', accountName: 'Equity', balanceCents: -100 },
    ];
    assert.equal(assertTrialBalanceBalanced(balanced).balanced, true);
    assert.deepEqual(detectUnmappedTbAccounts(balanced, new Set(['1010'])), ['3000']);
    const summary = reconcileTickAndTie(
      [{ accountCode: '1010', description: 'Cash', amountCents: 100, sourceErp: 'QB', category: 'BANK_REC' }],
      balanced,
    );
    assert.deepEqual(summary.unmappedTbAccounts, ['3000']);
  });

  it('invalidates stale sign-offs after cell edits and enforces AU-C 230 sign-off gates', () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-sign-'));
    try {
      const store = initStore(dir, 'CPA');
      const preparer: SeatAclContext = { seatId: 'prep-1', role: 'preparer', allowedClientIds: ['acme'] };
      const reviewer: SeatAclContext = { seatId: 'rev-1', role: 'reviewer', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat: preparer, store };
      let rec = createSheet(ctx, {
        clientId: 'acme', title: 'Cash', periodEnd: '2026-12-31',
        cells: { A1: { input: '100', kind: 'number' } },
      });

      const noted = applyReviewNote(rec.sheet, preparer, { cell: 'A1', text: 'Need bank rec' });
      rec = saveSheet(ctx, 'acme', noted, rec.sheet.revision);
      assert.throws(
        () => applySheetSignOff(rec.sheet, preparer, { tier: 'preparer', sheetSha256: rec.sha256 }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'SIGNOFF_BLOCKED',
      );

      rec = saveSheet(ctx, 'acme', { ...rec.sheet, review: { ...rec.sheet.review, notes: rec.sheet.review.notes.map((n) => ({ ...n, status: 'cleared' as const })) } }, rec.sheet.revision);
      assert.throws(
        () => applySheetSignOff(rec.sheet, reviewer, { tier: 'reviewer', sheetSha256: rec.sha256 }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'SIGNOFF_BLOCKED',
      );

      const prepSigned = applySheetSignOff(rec.sheet, preparer, { tier: 'preparer', sheetSha256: rec.sha256 });
      rec = saveSheet(ctx, 'acme', prepSigned, { expectedRevision: rec.sheet.revision, auditAction: 'SHEET_SIGNED_OFF' });
      assert.throws(
        () => applySheetSignOff(rec.sheet, { ...preparer, role: 'reviewer' }, { tier: 'reviewer', sheetSha256: rec.sha256 }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'SIGNOFF_BLOCKED',
      );
      const revSigned = applySheetSignOff(rec.sheet, reviewer, { tier: 'reviewer', sheetSha256: rec.sha256 });
      rec = saveSheet({ ...ctx, seat: reviewer }, 'acme', revSigned, { expectedRevision: rec.sheet.revision, auditAction: 'SHEET_SIGNED_OFF' });
      assert.equal(rec.sheet.review.signOffs.preparer?.seatId, 'prep-1');
      assert.equal(rec.sheet.review.signOffs.reviewer?.seatId, 'rev-1');

      rec = saveSheet(ctx, 'acme', { ...rec.sheet, cells: { A1: { input: '200', kind: 'number' } } }, rec.sheet.revision);
      assert.equal(rec.sheet.review.signOffs.preparer, undefined);
      assert.equal(rec.sheet.review.signOffs.reviewer, undefined);
      assert.ok(ctx.store.auditLog.some((e) => e.action === 'SHEET_SIGNOFFS_INVALIDATED'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports lead-sheet codes, AJE/RJE/PJE bases, and bidirectional BROKEN_XREF detection', () => {
    assert.equal(listLeadSheetSections().length, 13);
    assert.equal(listLeadSheetSections().some((s) => s.alpha === 'A' && s.numeric === 'A'), true);
    assert.equal(resolveLeadSheetSection('EE')?.title, 'Stockholders / Members Equity');
    assert.equal(resolveLeadSheetSection('40')?.title, 'Other Income / Expense and Income Taxes');
    for (const tpl of listStarterTemplates()) {
      assert.ok(tpl.leadSheetCode.length > 0);
      assert.ok(tpl.leadSheetNumeric.length > 0);
    }
    assert.equal(getStarterTemplate('cash-recon')?.leadSheetCode, 'A');

    const pje = buildPjeSummary([
      { mappingId: 'p1', amountCents: 500, basis: 'iron-curtain' },
      { mappingId: 'p2', amountCents: 800, basis: 'rollover', priorYearCents: 300 },
    ]);
    assert.equal(pje.ironCurtainCents, 1300);
    assert.equal(pje.rolloverCents, 1000);
    assert.equal(normalizeEntryType(undefined), 'AJE');
    assert.equal(normalizeEntryType('rje'), 'RJE');
    assert.equal(normalizePjeBasis(undefined), 'iron-curtain');
    assert.equal(normalizePjeBasis('rollover'), 'rollover');
    assert.throws(() => normalizeEntryType('XYZ'), WorkpapersError);
    assert.throws(() => normalizePjeBasis('other'), WorkpapersError);

    const dir = mkdtempSync(join(tmpdir(), 'swp-xref-'));
    try {
      let store = initStore(dir, 'CPA');
      store = setClientBooks(store, 'acme', {
        trialBalance: [
          { accountCode: '1010', accountName: 'Cash', balanceCents: 10_000 },
          { accountCode: '3000', accountName: 'Equity', balanceCents: -10_000 },
        ],
      });
      saveStore(dir, store);
      const seat: SeatAclContext = { seatId: 'o1', role: 'owner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store };
      createSheet(ctx, {
        clientId: 'acme',
        title: 'Cash Lead',
        periodEnd: '2026-12-31',
        cells: {
          A1: { input: '100', kind: 'number' },
          B1: { input: '=TIE(A1,"1010")', kind: 'formula' },
          C1: { input: '=MissingSheet!A1', kind: 'formula' },
        },
        tieBindings: [{ cell: 'Z9', accountCode: '9999' }],
      });
      const loaded = loadSheet(ctx, 'acme', 'WP-CUST-01');
      const books = { trialBalance: store.clientBooks?.['acme']?.trialBalance ?? [] };
      const xrefs = detectBrokenXrefs([loaded.sheet], new Set(['1010', '3000']), buildSheetDataContext(books));
      assert.ok(xrefs.length >= 2);
      assert.throws(() => assertNoBrokenXrefs(xrefs), (e: unknown) => e instanceof WorkpapersError && e.code === 'BROKEN_XREF');
      const bi = reconcileBidirectionalTieOut(ctx, 'acme');
      assert.equal(bi.scheduleToLead.tiedCount >= 1, true);
      assert.ok(bi.brokenXrefs.length >= 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
