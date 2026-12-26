import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import {
  WorkpapersError,
  applySheetSignOff,
  assembleFinancialStatements,
  assembleLeadSheets,
  buildPjeSummary,
  createEngagement,
  createSheet,
  initStore,
  isLeadSheetCode,
  listLeadSheetSections,
  loadEngagement,
  mapAccountToLeadSheet,
  rolloverEngagement,
  saveEngagement,
  saveSheet,
  type SeatAclContext,
} from '../src/index.ts';

const TB = [
  { accountCode: '1010', accountName: 'Cash', balanceCents: 50_000 },
  { accountCode: '1100', accountName: 'AR', balanceCents: 20_000 },
  { accountCode: '1300', accountName: 'Inventory', balanceCents: 10_000 },
  { accountCode: '1410', accountName: 'Prepaid Insurance', balanceCents: 5_000 },
  { accountCode: '1600', accountName: 'Equipment', balanceCents: 40_000 },
  { accountCode: '1900', accountName: 'Deposits', balanceCents: 2_000 },
  { accountCode: '2000', accountName: 'AP', balanceCents: -15_000 },
  { accountCode: '2500', accountName: 'Term Loan', balanceCents: -30_000 },
  { accountCode: '2800', accountName: 'Deferred Rent', balanceCents: -4_000 },
  { accountCode: '3000', accountName: 'Equity', balanceCents: -70_000 },
  { accountCode: '4000', accountName: 'Revenue', balanceCents: -25_000 },
  { accountCode: '5000', accountName: 'COGS', balanceCents: 12_000 },
  { accountCode: '6100', accountName: 'OpEx', balanceCents: 8_000 },
  { accountCode: '8100', accountName: 'Interest Expense', balanceCents: 3_000 },
  { accountCode: '9100', accountName: 'Tax Expense', balanceCents: -6_000 },
];

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'swp-spece-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Spec E remaining CPA audit gaps', () => {
  it('blocks partner sign-off until reviewer has signed and keeps SoD plus open-note gates', () => {
    withDir((dir) => {
      const store = initStore(dir, 'CPA');
      const preparer: SeatAclContext = { seatId: 'prep-1', role: 'preparer', allowedClientIds: ['acme'] };
      const reviewer: SeatAclContext = { seatId: 'rev-1', role: 'reviewer', allowedClientIds: ['acme'] };
      const partner: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat: preparer, store };
      let rec = createSheet(ctx, {
        clientId: 'acme', title: 'Cash', periodEnd: '2026-12-31',
        cells: { A1: { input: '100', kind: 'number' } },
      });
      assert.throws(
        () => applySheetSignOff(rec.sheet, partner, { tier: 'partner', sheetSha256: rec.sha256 }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'SIGNOFF_BLOCKED',
      );
      rec = saveSheet(ctx, 'acme', applySheetSignOff(rec.sheet, preparer, { tier: 'preparer', sheetSha256: rec.sha256 }), rec.sheet.revision);
      assert.throws(
        () => applySheetSignOff(rec.sheet, partner, { tier: 'partner', sheetSha256: rec.sha256 }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'SIGNOFF_BLOCKED',
      );
      rec = saveSheet({ ...ctx, seat: reviewer }, 'acme', applySheetSignOff(rec.sheet, reviewer, { tier: 'reviewer', sheetSha256: rec.sha256 }), rec.sheet.revision);
      assert.throws(
        () => applySheetSignOff(rec.sheet, { ...reviewer, role: 'partner' }, { tier: 'partner', sheetSha256: rec.sha256 }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'SIGNOFF_BLOCKED',
      );
      const signed = applySheetSignOff(rec.sheet, partner, { tier: 'partner', sheetSha256: rec.sha256 });
      assert.equal(signed.review.signOffs.partner?.seatId, 'ptnr-1');
    });
  });

  it('maps the canonical 13-section Spec E taxonomy by deterministic account ranges', () => {
    const sections = listLeadSheetSections();
    assert.equal(sections.length, 13);
    assert.deepEqual(sections.map((s) => s.title), [
      'Cash and Cash Equivalents',
      'Accounts Receivable and Allowance',
      'Inventory',
      'Prepaid Expenses and Other Current Assets',
      'Property, Plant, and Equipment (Net)',
      'Accounts Payable',
      'Accrued Liabilities and Payroll Taxes',
      'Notes Payable and Long-Term Debt',
      'Stockholders / Members Equity',
      'Revenue (Net)',
      'Cost of Goods Sold',
      'Operating Expenses',
      'Other Income / Expense and Income Taxes',
    ]);
    assert.equal(mapAccountToLeadSheet('1010')?.alpha, 'A');
    assert.equal(mapAccountToLeadSheet('1100')?.alpha, 'B');
    assert.equal(mapAccountToLeadSheet('1200')?.alpha, 'C');
    assert.equal(mapAccountToLeadSheet('1300')?.alpha, 'D');
    assert.equal(mapAccountToLeadSheet('1410')?.alpha, 'D');
    assert.equal(mapAccountToLeadSheet('1600')?.alpha, 'E');
    assert.equal(mapAccountToLeadSheet('1900')?.alpha, 'E');
    assert.equal(mapAccountToLeadSheet('1999')?.alpha, undefined);
    assert.equal(mapAccountToLeadSheet('2000')?.alpha, 'AA');
    assert.equal(mapAccountToLeadSheet('2100')?.alpha, 'BB');
    assert.equal(mapAccountToLeadSheet('2500')?.alpha, 'CC');
    assert.equal(mapAccountToLeadSheet('2800')?.alpha, 'CC');
    assert.equal(mapAccountToLeadSheet('3000')?.alpha, 'EE');
    assert.equal(mapAccountToLeadSheet('4000')?.alpha, '10');
    assert.equal(mapAccountToLeadSheet('6100')?.alpha, '30');
    assert.equal(mapAccountToLeadSheet('9100')?.alpha, '40');
    assert.equal(mapAccountToLeadSheet('10100')?.alpha, 'A');
    assert.equal(mapAccountToLeadSheet('SUSPENSE')?.alpha, undefined);
    assert.equal(mapAccountToLeadSheet('999', { '999': 'A' })?.title, 'Cash and Cash Equivalents');
    assert.equal(isLeadSheetCode('40'), true);
    assert.equal(isLeadSheetCode('ZZ'), false);
    assert.equal(mapAccountToLeadSheet('12')?.alpha, undefined);
  });

  it('fails closed with UNMAPPED_ACCOUNTS when assembling lead sheets or financial statements', () => {
    const binder = assembleLeadSheets(TB);
    assert.equal(binder.sections.length, 13);
    assert.equal(binder.sections[0]?.totalCents, 50_000);
    const fs = assembleFinancialStatements(TB);
    assert.equal(fs.assetsCents, 127_000);
    assert.equal(fs.liabilitiesCents, 49_000);
    assert.equal(fs.equityCents, 70_000);
    assert.equal(fs.revenueCents, 25_000);
    const unmapped = [...TB, { accountCode: 'SUSPENSE', accountName: 'Suspense', balanceCents: 1 }, { accountCode: '3999', accountName: 'Plug', balanceCents: -1 }];
    assert.throws(
      () => assembleLeadSheets(unmapped),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'UNMAPPED_ACCOUNTS',
    );
    assert.throws(
      () => assembleFinancialStatements([{ accountCode: 'CASHX', accountName: 'Cash', balanceCents: 100 }, { accountCode: '3000', accountName: 'Equity', balanceCents: -100 }]),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'UNMAPPED_ACCOUNTS',
    );
    const zeroUnmapped = [
      { accountCode: '1010', accountName: 'Cash', balanceCents: 100 },
      { accountCode: '3000', accountName: 'Equity', balanceCents: -100 },
      { accountCode: 'ZZZZ', accountName: 'Zero suspense', balanceCents: 0 },
    ];
    assert.equal(assembleLeadSheets(zeroUnmapped).sections[0]?.accounts.length, 1);
    const mapped = assembleLeadSheets(
      [{ accountCode: 'CASHX', accountName: 'Cash', balanceCents: 100 }, { accountCode: '3000', accountName: 'Equity', balanceCents: -100 }],
      { CASHX: 'A' },
    );
    assert.equal(mapped.sections[0]?.accounts[0]?.accountCode, 'CASHX');
    assert.equal(fs.netIncomeCents, 8_000);
    assert.throws(
      () => assembleLeadSheets(null as unknown as typeof TB),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
    );
  });

  it('evaluates every SUD item on both Iron Curtain and Rollover bases against materiality', () => {
    const sud = buildPjeSummary([
      { mappingId: 'u1', amountCents: 1_200, priorYearCents: 200 },
      { mappingId: 'u2', amountCents: -400, priorYearCents: -100 },
    ], 500);
    assert.equal(sud.items[0]?.ironCurtainEffectCents, 1_200);
    assert.equal(sud.items[0]?.rolloverEffectCents, 1_000);
    assert.equal(sud.items[1]?.ironCurtainEffectCents, -400);
    assert.equal(sud.items[1]?.rolloverEffectCents, -300);
    assert.equal(sud.ironCurtainCents, 800);
    assert.equal(sud.rolloverCents, 700);
    assert.equal(sud.ironCurtainMaterial, true);
    assert.equal(sud.rolloverMaterial, true);
    assert.equal(sud.materialityBreach, true);
    const under = buildPjeSummary([{ mappingId: 'u3', amountCents: 100, priorYearCents: 40 }], 100);
    assert.equal(under.ironCurtainCents, 100);
    assert.equal(under.rolloverCents, 60);
    assert.equal(under.materialityBreach, false);
    const icOnly = buildPjeSummary([{ mappingId: 'u4', amountCents: 250, priorYearCents: 200 }], 100);
    assert.equal(icOnly.ironCurtainMaterial, true);
    assert.equal(icOnly.rolloverMaterial, false);
    assert.equal(icOnly.materialityBreach, true);
  });

  it('rolls an engagement forward, carries balances and mappings, and locks the prior year', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-roll-'));
    try {
      const store = initStore(dir, 'CPA');
      const seat: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store };
      const created = createEngagement(ctx, {
        clientId: 'acme',
        year: 2026,
        periodEnd: '2026-12-31',
        clientMetadata: { displayName: 'Acme LLC' },
        chartOfAccounts: [{ accountCode: '1010', accountName: 'Cash', leadSheetCode: 'A' }],
        leadSheetMappings: { '1010': 'A', '3000': 'EE' },
        permanentFileRefs: ['PF-ENGAGEMENT-LETTER'],
        trialBalance: [
          { accountCode: '1010', accountName: 'Cash', balanceCents: 10_000 },
          { accountCode: '3000', accountName: 'Equity', balanceCents: -10_000 },
        ],
      });
      assert.equal(created.locked, false);
      const rolled = rolloverEngagement(ctx, 'acme', 2026, 2027);
      assert.equal(rolled.prior.locked, true);
      assert.equal(rolled.next.year, 2027);
      assert.equal(rolled.next.periodEnd, '2027-12-31');
      assert.equal(rolled.next.clientMetadata.displayName, 'Acme LLC');
      assert.deepEqual(rolled.next.leadSheetMappings, { '1010': 'A', '3000': 'EE' });
      assert.deepEqual(rolled.next.permanentFileRefs, ['PF-ENGAGEMENT-LETTER']);
      assert.equal(rolled.next.openingBalances[0]?.balanceCents, 10_000);
      assert.equal(rolled.next.priorYearComparativeBalances[1]?.balanceCents, -10_000);
      assert.equal(loadEngagement(ctx, 'acme', 2026).locked, true);
      rmSync(join(dir, 'clients', 'acme', 'engagements', '2027.json'));
      const rolledAgain = rolloverEngagement(ctx, 'acme', 2026, 2027);
      assert.equal(rolledAgain.prior.locked, true);
      assert.throws(
        () => saveEngagement(ctx, { ...rolled.prior, clientMetadata: { displayName: 'Mutated' } }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'ENGAGEMENT_LOCKED',
      );
      assert.throws(
        () => rolloverEngagement(ctx, 'acme', 2026, 2028),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
      );

      const tbPath = join(dir, 'tb.json');
      writeFileSync(tbPath, JSON.stringify([
        { accountCode: '1010', accountName: 'Cash', balanceCents: 4_000 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -4_000 },
      ]));
      const cliDir = mkdtempSync(join(tmpdir(), 'swp-roll-cli-'));
      try {
        assert.equal((await runCli(['init', '--dir', cliDir, '--firm', 'CPA'])).exitCode, 0);
        const createdCli = await runCli([
          'engagement-create', '--dir', cliDir, '--seat', 'o1', '--allowed-clients', 'acme',
          '--client', 'acme', '--year', '2026', '--name', 'Acme LLC', '--tb', tbPath,
          '--permanent-files', 'PF-1,PF-2',
        ]);
        assert.equal(createdCli.exitCode, 0);
        const rolledCli = await runCli([
          'engagement-rollover', '--dir', cliDir, '--seat', 'o1', '--allowed-clients', 'acme',
          '--client', 'acme', '--from-year', '2026', '--to-year', '2027',
        ]);
        assert.equal(rolledCli.exitCode, 0);
        assert.match(rolledCli.stdout, /"year": 2027/);
        assert.match(rolledCli.stdout, /"locked": true/);
      } finally {
        rmSync(cliDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('covers engagement fail-closed branches, unlocked saves, and CLI mapping ingest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-eng-edge-'));
    try {
      const store = initStore(dir, 'CPA');
      const seat: SeatAclContext = { seatId: 'ptnr-1', role: 'partner', allowedClientIds: ['acme'] };
      const ctx = { dataDir: dir, seat, store };
      assert.throws(
        () => createEngagement(ctx, {
          clientId: 'acme', year: 1800, periodEnd: '2026-12-31', clientMetadata: { displayName: 'Acme' },
        }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
      );
      const created = createEngagement(ctx, {
        clientId: 'acme', year: 2026, periodEnd: '2026-12-31', clientMetadata: { displayName: 'Acme' },
      });
      const saved = saveEngagement(ctx, { ...created, clientMetadata: { displayName: 'Acme Updated' } });
      assert.equal(saved.clientMetadata.displayName, 'Acme Updated');
      assert.throws(
        () => createEngagement(ctx, {
          clientId: 'acme', year: 2026, periodEnd: '2026-12-31', clientMetadata: { displayName: 'Acme' },
        }),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
      );
      assert.throws(
        () => loadEngagement(ctx, 'acme', 2025),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'NOT_FOUND',
      );
      const denied: SeatAclContext = { seatId: 'x', role: 'partner', allowedClientIds: ['other'] };
      assert.throws(
        () => loadEngagement({ ...ctx, seat: denied }, 'acme', 2026),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'ACL_DENIED',
      );
      writeFileSync(join(dir, 'clients', 'acme', 'engagements', '2026.json'), '{"schemaVersion":"9.0.0"}');
      assert.throws(
        () => loadEngagement(ctx, 'acme', 2026),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
      );

      const cliDir = mkdtempSync(join(tmpdir(), 'swp-eng-cli-'));
      try {
        assert.equal((await runCli(['init', '--dir', cliDir])).exitCode, 0);
        const mapPath = join(cliDir, 'map.json');
        const chartPath = join(cliDir, 'chart.json');
        const badMap = join(cliDir, 'bad-map.json');
        const badTb = join(cliDir, 'bad-tb.json');
        writeFileSync(mapPath, JSON.stringify({ '1010': 'A' }));
        writeFileSync(chartPath, JSON.stringify([{ accountCode: '1010', accountName: 'Cash', leadSheetCode: 'A' }]));
        writeFileSync(badMap, JSON.stringify(['A']));
        writeFileSync(badTb, JSON.stringify({ not: 'array' }));
        const createdCli = await runCli([
          'engagement-create', '--dir', cliDir, '--seat', 'o1', '--allowed-clients', 'acme',
          '--client', 'acme', '--year', '2026', '--chart', chartPath, '--mappings', mapPath,
        ]);
        assert.equal(createdCli.exitCode, 0);
        const badMapCli = await runCli([
          'engagement-create', '--dir', cliDir, '--seat', 'o1', '--allowed-clients', 'beta',
          '--client', 'beta', '--year', '2026', '--mappings', badMap,
        ]);
        assert.equal(badMapCli.exitCode, 1);
        const badTbCli = await runCli([
          'engagement-create', '--dir', cliDir, '--seat', 'o1', '--allowed-clients', 'beta',
          '--client', 'beta', '--year', '2026', '--tb', badTb,
        ]);
        assert.equal(badTbCli.exitCode, 1);
      } finally {
        rmSync(cliDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
