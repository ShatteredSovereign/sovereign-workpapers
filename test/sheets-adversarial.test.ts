import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildSheetDataContext,
  createSheet,
  evaluateWorkbook,
  exportSheetToDelimited,
  initStore,
  loadSheet,
  parseFormula,
  recalcWorkbook,
  saveSheet,
  saveStore,
  setClientBooks,
  type CustomSheet,
  type SeatAclContext,
  type SheetCell,
} from '../src/index.ts';

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'swp-sheets-adv-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeSheet(wpRef: string, title: string, cells: Record<string, SheetCell>): CustomSheet {
  const now = '2026-12-26T20:00:00.000Z';
  return {
    schemaVersion: '1.0',
    kind: 'sovereign.workpapers.custom-sheet',
    wpRef,
    clientId: 'c1',
    title,
    periodEnd: '2026-12-31',
    revision: 1,
    grid: { rowCount: 5000, colCount: 200, frozenRows: 0, frozenCols: 0 },
    cells,
    columns: {},
    rows: {},
    review: { tickmarks: {}, notes: [], signOffs: {}, lockedAfterPartnerSignOff: true },
    tieBindings: [],
    ajeMappings: [],
    print: {
      orientation: 'portrait',
      paper: 'letter',
      fitToWidth: true,
      showFormulas: false,
      showTickmarks: true,
      showNotes: true,
      headerLines: [],
    },
    provenance: { createdBySeatId: 's1', createdAtUtc: now, updatedBySeatId: 's1', updatedAtUtc: now },
  };
}

test('WP-CS-01: formula DoS defenses (deep parens, long formula, >255 args, huge range, time budget)', () => {
  const deep = '=' + '('.repeat(100) + '1' + ')'.repeat(100);
  assert.deepEqual(parseFormula(deep), { t: 'err', code: '#LIMIT!' });

  const huge = '=' + '1+'.repeat(2500) + '1';
  assert.deepEqual(parseFormula(huge), { t: 'err', code: '#LIMIT!' });

  const manyArgs = '=SUM(' + Array.from({ length: 260 }, () => '1').join(',') + ')';
  assert.deepEqual(parseFormula(manyArgs), { t: 'err', code: '#LIMIT!' });

  const rangeSheet = makeSheet('WP-CUST-01', 'DoS', {
    A1: { input: '=SUM(A2:GR5000) + SUM(A2:GR5000)', kind: 'formula' },
  });
  const res = evaluateWorkbook([rangeSheet], 'WP-CUST-01', buildSheetDataContext(undefined));
  assert.equal(res.cachedResults['A1']?.v, '#LIMIT!');

  const budgetSheet = makeSheet('WP-CUST-01', 'Budget', {
    A1: { input: '=1+2+3', kind: 'formula' },
  });
  const timedOut = evaluateWorkbook([budgetSheet], 'WP-CUST-01', buildSheetDataContext(undefined), -1);
  assert.equal(timedOut.incomplete, true);
  assert.equal(timedOut.cachedResults['A1']?.v, '#LIMIT!');
});

test('WP-CS-02: direct & cross-sheet cycles -> #CYCLE!, never masked by IFERROR', () => {
  const sA = makeSheet('WP-CUST-01', 'SheetA', {
    A1: { input: '=A1+1', kind: 'formula' },
    A2: { input: '=IFERROR(A1, 0)', kind: 'formula' },
    B1: { input: '=SheetB!B1 + 1', kind: 'formula' },
    C1: { input: '=IFERROR(' + '('.repeat(70) + '1' + ')'.repeat(70) + ', 0)', kind: 'formula' },
  });
  const sB = makeSheet('WP-CUST-02', 'SheetB', {
    B1: { input: '=SheetA!B1 + 1', kind: 'formula' },
  });
  const res = evaluateWorkbook([sA, sB], 'WP-CUST-01', buildSheetDataContext(undefined));
  assert.equal(res.cachedResults['A1']?.v, '#CYCLE!');
  assert.equal(res.cachedResults['A2']?.v, '#CYCLE!');
  assert.equal(res.cachedResults['B1']?.v, '#CYCLE!');
  assert.equal(res.cachedResults['C1']?.v, '#LIMIT!');
});

test('WP-CS-03: strict cross-client TB isolation with ZERO workspace fallback (Decision D1)', () => {
  withTempDir((dir) => {
    let store = initStore(dir, 'CPA Firm');
    store.trialBalance.push({ accountCode: '1100', accountName: 'Workspace Cash', balanceCents: 999_999 });
    store = setClientBooks(store, 'client-a', {
      trialBalance: [{ accountCode: '1100', accountName: 'Client A Cash', balanceCents: 100_000 }],
    });
    saveStore(dir, store);

    const seatBoth: SeatAclContext = { seatId: 'o1', role: 'owner', allowedClientIds: ['client-a', 'client-b'] };
    const seatOnlyA: SeatAclContext = { seatId: 'p1', role: 'preparer', allowedClientIds: ['client-a'] };
    const ctxBoth = { dataDir: dir, seat: seatBoth, store };

    createSheet(ctxBoth, {
      clientId: 'client-a',
      title: 'CashA',
      periodEnd: '2026-12-31',
      cells: { A1: { input: '=TB("1100")', kind: 'formula' } },
    });
    createSheet(ctxBoth, {
      clientId: 'client-b',
      title: 'CashB',
      periodEnd: '2026-12-31',
      cells: {
        A1: { input: '=TB("1100")', kind: 'formula' },
        A2: { input: '=CashA!A1', kind: 'formula' },
      },
    });

    const evalA = recalcWorkbook(ctxBoth, 'client-a', 'WP-CUST-01');
    assert.equal(evalA.cachedResults['A1']?.v, '1000');

    const evalB = recalcWorkbook(ctxBoth, 'client-b', 'WP-CUST-01');
    assert.equal(evalB.cachedResults['A1']?.v, '#NO_TB!');
    assert.equal(evalB.cachedResults['A2']?.v, '#REF!');

    assert.throws(
      () => loadSheet({ dataDir: dir, seat: seatOnlyA, store }, 'client-b', 'WP-CUST-01'),
      (e: { code?: string }) => e.code === 'ACL_DENIED',
    );
  });
});

test('WP-CS-04 & WP-CS-10: path traversal, Windows reserved names, symlinks, schema major rejection, revision conflict', () => {
  withTempDir((dir) => {
    const store = initStore(dir, 'CPA Firm');
    const seat: SeatAclContext = { seatId: 'o1', role: 'owner', allowedClientIds: ['acme', 'CON', '../evil'] };
    const ctx = { dataDir: dir, seat, store };

    assert.throws(
      () => createSheet(ctx, { clientId: '../evil', title: 'Bad', periodEnd: '2026-12-31' }),
      (e: { code?: string }) => e.code === 'INVALID_INPUT' || e.code === 'PATH_TRAVERSAL',
    );
    assert.throws(
      () => createSheet(ctx, { clientId: 'CON', title: 'Reserved', periodEnd: '2026-12-31' }),
      (e: { code?: string }) => e.code === 'PATH_TRAVERSAL',
    );

    const rec = createSheet(ctx, {
      clientId: 'acme',
      title: 'ConflictTest',
      periodEnd: '2026-12-31',
      cells: { A1: { input: '1', kind: 'number' } },
    });

    const saved = saveSheet(ctx, 'acme', rec.sheet, 1);
    assert.equal(saved.sheet.revision, 2);
    assert.throws(
      () => saveSheet(ctx, 'acme', rec.sheet, 1),
      (e: { code?: string }) => e.code === 'SHEET_CONFLICT',
    );

    writeFileSync(rec.filePath, JSON.stringify({ ...saved.sheet, schemaVersion: '2.0' }));
    assert.throws(
      () => loadSheet(ctx, 'acme', 'WP-CUST-01'),
      (e: { code?: string }) => e.code === 'SHEET_SCHEMA_UNSUPPORTED',
    );

    const decoy = join(dir, 'decoy.json');
    writeFileSync(decoy, JSON.stringify(saved.sheet));
    const linkPath = join(dir, 'clients', 'acme', 'Workpapers', 'sheets', 'WP-CUST-99.json');
    symlinkSync(decoy, linkPath);
    assert.throws(
      () => loadSheet(ctx, 'acme', 'WP-CUST-99'),
      (e: { code?: string }) => e.code === 'SYMLINK_REJECTED',
    );
  });
});

test('WP-CS-06: CSV injection neutralization on text while keeping pure negative numbers clean (D3)', () => {
  const sheet = makeSheet('WP-CUST-01', 'Inj', {
    A1: { input: '-42.75', kind: 'number' },
    B1: { input: '=1+1', kind: 'formula' },
    C1: { input: '=HYPERLINK("http://evil")', kind: 'text' },
    D1: { input: '  +cmd|calc', kind: 'text' },
    E1: { input: '@SUM(A1)', kind: 'text' },
  });
  const evalRes = evaluateWorkbook([sheet], 'WP-CUST-01', buildSheetDataContext(undefined));
  const csvDefault = exportSheetToDelimited(sheet, evalRes);
  assert.ok(csvDefault.startsWith('-42.75,2,'));
  assert.ok(csvDefault.includes("'=HYPERLINK"));
  assert.ok(csvDefault.includes("'+cmd|calc"));
  assert.ok(csvDefault.includes("'@SUM(A1)"));

  const csvRawFormulas = exportSheetToDelimited(sheet, evalRes, { formulas: true, unsafeKeepFormulas: true });
  assert.ok(csvRawFormulas.startsWith('-42.75,=1+1,'));
  assert.ok(csvRawFormulas.includes("'=HYPERLINK"));
});
