import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyCellTickmark,
  applyClearReviewNote,
  applyReviewNote,
  applySheetSignOff,
  applySheetUnlock,
  canPerformReviewAction,
  canPerformWorkpapersAction,
  canTickReviewTier,
  createSheet,
  deleteSheet,
  initStore,
  isSheetLocked,
  listSheets,
  loadSheet,
  loadStore,
  recalcWorkbook,
  reconcileClientCustomSheets,
  saveFirmTemplate,
  saveSheet,
  setClientBooks,
  saveStore,
  verifyAuditChain,
  type SeatAclContext,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'swp-sheets-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => rmSync(dir, { recursive: true, force: true }));
}

test('reviewer role RBAC & 3-tier review permission helpers (Decision D2)', () => {
  assert.equal(canPerformWorkpapersAction('reviewer', 'edit_schedules'), true);
  assert.equal(canPerformWorkpapersAction('reviewer', 'export_aje'), false);
  assert.equal(canTickReviewTier('preparer', 'preparer'), true);
  assert.equal(canTickReviewTier('preparer', 'reviewer'), false);
  assert.equal(canTickReviewTier('reviewer', 'preparer'), true);
  assert.equal(canTickReviewTier('reviewer', 'reviewer'), true);
  assert.equal(canTickReviewTier('reviewer', 'partner'), false);
  assert.equal(canTickReviewTier('partner', 'partner'), true);
  assert.equal(canPerformReviewAction('reviewer', 'clear_note'), true);
  assert.equal(canPerformReviewAction('preparer', 'clear_note'), false);
  assert.equal(canPerformReviewAction('reviewer', 'save_firm_template'), false);
  assert.equal(canPerformReviewAction('partner', 'save_firm_template'), true);
});

test('sheet persistence: history pruning (>20), unknown fields (WP-CS-12), review ticks, partner lock, firm template (D3)', async () => {
  await withTempDir((dir) => {
    const store = initStore(dir, 'CPA Firm');
    const partner: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
    const reviewer: SeatAclContext = { seatId: 'rev-1', role: 'reviewer', allowedClientIds: ['acme'] };
    const preparer: SeatAclContext = { seatId: 'prep-1', role: 'preparer', allowedClientIds: ['acme'] };
    const ctx = { dataDir: dir, seat: preparer, store };

    const created = createSheet(ctx, {
      clientId: 'acme',
      title: 'Prepaids',
      periodEnd: '2026-12-31',
      cells: {
        A1: { input: 'Policy A', kind: 'text', note: 'Client invoice #42' },
        B1: { input: '1200', kind: 'number' },
        C1: { input: '=B1/12', kind: 'formula' },
      },
    });
    assert.equal(created.sheet.wpRef, 'WP-CUST-01');
    assert.equal(listSheets(ctx, 'acme').length, 1);

    assert.throws(
      () => createSheet(ctx, { clientId: 'acme', title: 'prepaids', periodEnd: '2026-12-31' }),
      (e: { code?: string }) => e.code === 'SHEET_DUPLICATE_TITLE',
    );

    const rawWithExtra = {
      ...created.sheet,
      schemaVersion: '1.1',
      futureSheetMeta: { tag: 'v1.1-extra' },
      cells: {
        ...created.sheet.cells,
        B1: { ...created.sheet.cells['B1'], futureCellProp: 777 },
      },
      review: { ...created.sheet.review, futureReviewProp: 'kept' },
    };
    writeFileSync(created.filePath, JSON.stringify(rawWithExtra, null, 2));

    let rec = loadSheet(ctx, 'acme', 'WP-CUST-01');
    let next = applyCellTickmark(rec.sheet, preparer, { cell: 'B1', tier: 'preparer', symbol: 'F' });
    next = applyCellTickmark(next, reviewer, { cell: 'B1', tier: 'reviewer', symbol: 'R' });
    next = applyReviewNote(next, preparer, { cell: 'B1', text: 'Verify invoice' });
    const noteId = next.review.notes[0]!.noteId;
    assert.throws(
      () => applyClearReviewNote(next, preparer, noteId),
      (e: { code?: string }) => e.code === 'UNAUTHORIZED',
    );
    next = applyClearReviewNote(next, reviewer, noteId);
    rec = saveSheet(ctx, 'acme', next, rec.sheet.revision);
    assert.equal((rec.sheet as Record<string, unknown>)['futureSheetMeta'] !== undefined, true);
    assert.equal((rec.sheet.cells['B1'] as Record<string, unknown>)['futureCellProp'], 777);
    assert.equal((rec.sheet.review as Record<string, unknown>)['futureReviewProp'], 'kept');

    rec = saveSheet(
      ctx,
      'acme',
      { ...rec.sheet, cells: { ...rec.sheet.cells, B1: { ...rec.sheet.cells['B1']!, bold: true } } },
      rec.sheet.revision,
    );
    assert.equal((rec.sheet.review.tickmarks['B1'] ?? []).length, 2);

    rec = saveSheet(
      ctx,
      'acme',
      { ...rec.sheet, cells: { ...rec.sheet.cells, B1: { ...rec.sheet.cells['B1']!, input: '1500' } } },
      rec.sheet.revision,
    );
    assert.equal(rec.sheet.review.tickmarks['B1'], undefined);
    assert.ok(ctx.store.auditLog.some((e) => e.action === 'SHEET_TICKS_CLEARED'));

    const partnerCtx = { dataDir: dir, seat: partner, store: ctx.store };
    assert.throws(
      () => saveFirmTemplate(ctx, 'acme', 'WP-CUST-01', 'std-prepaids'),
      (e: { code?: string }) => e.code === 'UNAUTHORIZED',
    );
    const tpl = saveFirmTemplate(partnerCtx, 'acme', 'WP-CUST-01', 'std-prepaids');
    assert.equal(tpl.template.cells['B1']?.kind, 'blank');
    assert.equal(tpl.template.cells['B1']?.input, '');
    assert.equal(tpl.template.cells['C1']?.kind, 'formula');
    assert.equal(tpl.template.cells['A1']?.note, undefined);

    const prepSigned = applySheetSignOff(rec.sheet, preparer, { tier: 'preparer', sheetSha256: rec.sha256 });
    rec = saveSheet(ctx, 'acme', prepSigned, { expectedRevision: rec.sheet.revision, auditAction: 'SHEET_SIGNED_OFF' });
    const revSigned = applySheetSignOff(rec.sheet, reviewer, { tier: 'reviewer', sheetSha256: rec.sha256 });
    rec = saveSheet({ ...ctx, seat: reviewer }, 'acme', revSigned, { expectedRevision: rec.sheet.revision, auditAction: 'SHEET_SIGNED_OFF' });
    const signed = applySheetSignOff(rec.sheet, partner, { tier: 'partner', sheetSha256: rec.sha256 });
    rec = saveSheet(partnerCtx, 'acme', signed, {
      expectedRevision: rec.sheet.revision,
      allowLockedReviewMutation: true,
      auditAction: 'SHEET_SIGNED_OFF',
    });
    assert.equal(isSheetLocked(rec.sheet), true);
    assert.throws(
      () => saveSheet(ctx, 'acme', rec.sheet, rec.sheet.revision),
      (e: { code?: string }) => e.code === 'SHEET_LOCKED',
    );
    assert.throws(
      () => applySheetUnlock(rec.sheet, reviewer),
      (e: { code?: string }) => e.code === 'UNAUTHORIZED',
    );
    const unlocked = applySheetUnlock(rec.sheet, partner);
    rec = saveSheet(partnerCtx, 'acme', unlocked, {
      expectedRevision: rec.sheet.revision,
      allowLockedReviewMutation: true,
      auditAction: 'SHEET_UNLOCKED',
    });

    for (let i = 0; i < 22; i++) {
      rec = saveSheet(
        ctx,
        'acme',
        { ...rec.sheet, cells: { ...rec.sheet.cells, B1: { input: String(100 + i), kind: 'number' } } },
        rec.sheet.revision,
      );
    }
    const histFiles = readdirSync(join(dir, 'clients', 'acme', 'Workpapers', 'sheets', '.history', 'WP-CUST-01'));
    assert.equal(histFiles.length, 20);

    deleteSheet(ctx, 'acme', 'WP-CUST-01');
    assert.equal(listSheets(ctx, 'acme').length, 0);
    assert.equal(existsSync(rec.filePath), false);
    assert.equal(verifyAuditChain(loadStore(dir).auditLog), true);
  });
});

test('tie-bridge reconciles =TIE() and manual tieBindings against ClientBooks TB', async () => {
  await withTempDir((dir) => {
    let store = initStore(dir, 'CPA Firm');
    store = setClientBooks(store, 'acme', {
      trialBalance: [
        { accountCode: '1410', accountName: 'Prepaids', balanceCents: 120_000 },
        { accountCode: '2100', accountName: 'Accruals', balanceCents: 50_000 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -170_000 },
      ],
      materialityCents: 5_000,
    });
    saveStore(dir, store);
    const seat: SeatAclContext = { seatId: 'o1', role: 'owner', allowedClientIds: ['acme'] };
    const ctx = { dataDir: dir, seat, store };
    createSheet(ctx, {
      clientId: 'acme',
      title: 'Prepaids',
      periodEnd: '2026-12-31',
      cells: {
        B1: { input: '1200', kind: 'number' },
        C1: { input: '=TIE(B1, "1410")', kind: 'formula' },
        B2: { input: '510', kind: 'number' },
      },
      tieBindings: [{ cell: 'B2', accountCode: '2100' }],
    });
    const evalRes = recalcWorkbook(ctx, 'acme', 'WP-CUST-01');
    assert.equal(evalRes.cachedResults['C1']?.v, 'TIED');
    const summary = reconcileClientCustomSheets(ctx, 'acme');
    assert.equal(summary.tiedCount, 1);
    assert.equal(summary.varianceCount, 1);
    assert.equal(summary.materialVarianceCount, 0);
  });
});

test('CLI end-to-end: client-tb, client-wip, client-og, sheet-* commands', async () => {
  await withTempDir(async (dir) => {
    assert.equal((await runCli(['init', '--dir', dir])).exitCode, 0);

    const tbPath = join(dir, 'tb.json');
    writeFileSync(tbPath, JSON.stringify([
      { accountCode: '1410', accountName: 'Prepaids', balanceCents: 200_000 },
      { accountCode: '3000', accountName: 'Equity', balanceCents: -200_000 },
    ]));
    const wipPath = join(dir, 'wip.json');
    writeFileSync(
      wipPath,
      JSON.stringify([
        {
          jobId: 'J1',
          jobName: 'Job 1',
          baseContractCents: 10_000_000,
          approvedChangeOrdersCents: 0,
          costsIncurredToDateCents: 5_000_000,
          estimatedCostToCompleteCents: 5_000_000,
          billingsToDateCents: 4_000_000,
        },
      ]),
    );
    const ogPath = join(dir, 'og.json');
    writeFileSync(
      ogPath,
      JSON.stringify({
        wellId: 'W1',
        wellName: 'Well 1',
        owners: [{ ownerId: 'o1', ownerName: 'Op', interestType: 'WI', wiFixed8: 100_000_000, nriFixed8: 100_000_000 }],
        production: { period: '2026-12', oilBbl: 10, oilPriceCentsPerBbl: 7_000, gasMcf: 0, gasPriceCentsPerMcf: 0 },
      }),
    );

    const base = ['--dir', dir, '--seat', 'owner-1', '--role', 'owner', '--allowed-clients', 'acme', '--client', 'acme'];
    assert.equal((await runCli(['client-tb', ...base, '--tb', tbPath, '--as-of', '2026-12-31'])).exitCode, 0);
    assert.equal((await runCli(['client-wip', ...base, '--input', wipPath])).exitCode, 0);
    assert.equal((await runCli(['client-og', ...base, '--input', ogPath])).exitCode, 0);

    const created = await runCli(['sheet-new', ...base, '--title', 'Prepaids', '--period', '2026-12-31']);
    assert.equal(created.exitCode, 0);
    assert.equal((await runCli(['sheet-list', ...base])).exitCode, 0);
    assert.equal((await runCli(['sheet-set', ...base, '--ref', 'WP-CUST-01', '--cell', 'A1', '--input', '2000'])).exitCode, 0);
    assert.equal((await runCli(['sheet-set', ...base, '--ref', 'WP-CUST-01', '--cell', 'B1', '--input', '=TIE(A1,"1410")'])).exitCode, 0);

    const calc = await runCli(['sheet-calc', ...base, '--ref', 'WP-CUST-01']);
    assert.equal(calc.exitCode, 0);
    assert.ok(calc.stdout.includes('"TIED"'));

    assert.equal((await runCli(['sheet-tick', ...base, '--ref', 'WP-CUST-01', '--cell', 'A1', '--tier', 'preparer', '--symbol', 'F'])).exitCode, 0);
    assert.equal((await runCli(['sheet-tie', ...base])).exitCode, 0);

    const csvOut = join(dir, 'out.csv');
    const exp = await runCli(['sheet-export', ...base, '--ref', 'WP-CUST-01', '--format', 'csv', '--out', csvOut]);
    assert.equal(exp.exitCode, 0);
    assert.equal(existsSync(csvOut), true);

    const imp = await runCli(['sheet-import', ...base, '--file', csvOut, '--title', 'Reimported']);
    assert.equal(imp.exitCode, 0);

    assert.equal((await runCli(['sheet-save-template', ...base, '--ref', 'WP-CUST-01', '--template-id', 'firm-prepaids'])).exitCode, 0);
    const prepSeat = ['--dir', dir, '--seat', 'prep-1', '--role', 'preparer', '--allowed-clients', 'acme', '--client', 'acme'];
    const revSeat = ['--dir', dir, '--seat', 'rev-1', '--role', 'reviewer', '--allowed-clients', 'acme', '--client', 'acme'];
    const ptnrSeat = ['--dir', dir, '--seat', 'ptnr-1', '--role', 'partner', '--allowed-clients', 'acme', '--client', 'acme'];
    assert.equal((await runCli(['sheet-signoff', ...prepSeat, '--ref', 'WP-CUST-01', '--tier', 'preparer'])).exitCode, 0);
    assert.equal((await runCli(['sheet-signoff', ...revSeat, '--ref', 'WP-CUST-01', '--tier', 'reviewer'])).exitCode, 0);
    assert.equal((await runCli(['sheet-signoff', ...ptnrSeat, '--ref', 'WP-CUST-01', '--tier', 'partner'])).exitCode, 0);
    assert.equal(verifyAuditChain(loadStore(dir).auditLog), true);
  });
});


test('limits, rbac assertReviewTierAllowed, empty client tie-bridge, and multi-sheet tie-bridge', async () => {
  const { assertWpRef, assertSheetTitle, assertSafeCellKey, assertReviewTierAllowed } = await import('../src/index.ts');
  assert.throws(() => assertWpRef('BAD-01'), (e: { code?: string }) => e.code === 'INVALID_INPUT');
  assert.throws(() => assertSheetTitle('Bad!Title'), (e: { code?: string }) => e.code === 'INVALID_INPUT');
  assert.throws(() => assertSafeCellKey('999'), (e: { code?: string }) => e.code === 'INVALID_INPUT');
  assert.throws(() => assertReviewTierAllowed('preparer', 'partner'), (e: { code?: string }) => e.code === 'UNAUTHORIZED');

  await withTempDir((dir) => {
    let store = initStore(dir, 'CPA Firm');
    store = setClientBooks(store, 'acme', {
      trialBalance: [
        { accountCode: '1100', accountName: 'Cash', balanceCents: 100_000 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -100_000 },
      ],
    });
    saveStore(dir, store);
    const seat: SeatAclContext = { seatId: 'o1', role: 'owner', allowedClientIds: ['acme'] };
    const ctx = { dataDir: dir, seat, store };
    // Empty client tie-bridge
    assert.equal(reconcileClientCustomSheets(ctx, 'acme').lines.length, 0);
    // Two sheets with manual tieBinding on second sheet
    createSheet(ctx, { clientId: 'acme', title: 'S1', periodEnd: '2026-12-31', cells: { A1: { input: '1', kind: 'number' } } });
    createSheet(ctx, {
      clientId: 'acme',
      title: 'S2',
      periodEnd: '2026-12-31',
      cells: { A1: { input: '1000', kind: 'number' }, A2: { input: 'text', kind: 'text' } },
      tieBindings: [
        { cell: 'A1', accountCode: '1100' },
        { cell: 'A2', accountCode: '1100' },
      ],
    });
    const sum = reconcileClientCustomSheets(ctx, 'acme', 100);
    assert.equal(sum.tiedCount, 1);
  });
});
