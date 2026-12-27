import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  WorkpapersError,
  assertNoCrossClientRelabel,
  computeChangelogDelta,
  createEmptyStore,
  dismissWhatsNew,
  exportClientWorkpapersArchive,
  findDualKeyRecord,
  listClientEngagements,
  listClientYears,
  migrateWorkpapersStore,
  rolloverClientEngagementYear,
  rolloverEngagementBinder,
  shouldShowWhatsNew,
  verifyClientWorkpapersArchive,
  type BinderEngagement,
  type CustomSheet,
  type WorkpapersStore,
} from '../src/index.ts';
import { checkForUpdateOffline } from '../src/support/offline-update.ts';
import { runCli } from '../src/cli/main.ts';
import { sheetHasPriorYearClientState } from '../src/domain/binder-strip.ts';

const SSN = '123-45-6789';
const EIN = '12-3456789';
const ROUTING = 'Routing 021000021';
function engagement(partial: Partial<BinderEngagement> & Pick<BinderEngagement, 'engagementId' | 'year'>): BinderEngagement {
  return {
    schemaVersion: '1.0.0',
    fileId: partial.engagementId,
    periodEnd: String(partial.year) + '-12-31',
    locked: partial.locked ?? false,
    clientMetadata: partial.clientMetadata ?? { displayName: 'Client' },
    chartOfAccounts: partial.chartOfAccounts ?? [{ accountCode: '1010', accountName: 'Cash' }],
    leadSheetMappings: partial.leadSheetMappings ?? { '1010': 'A', '3900': 'EE' },
    permanentFileRefs: partial.permanentFileRefs ?? ['PF-LETTER'],
    trialBalance: partial.trialBalance ?? [
      { accountCode: '1010', accountName: 'Cash', balanceCents: 16_155_000 },
      { accountCode: '3900', accountName: 'Retained Earnings', balanceCents: -14_280_000 },
      { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000 },
      { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000 },
    ],
    adjustedTrialBalance: partial.adjustedTrialBalance ?? [
      { accountCode: '1010', accountName: 'Cash', balanceCents: 16_155_000 },
      { accountCode: '3900', accountName: 'Retained Earnings', balanceCents: -14_280_000 },
      { accountCode: '4000', accountName: 'Revenue', balanceCents: -8_000_000 },
      { accountCode: '6100', accountName: 'OpEx', balanceCents: 6_125_000 },
    ],
    openingBalances: [],
    priorYearComparativeBalances: [],
    ...partial,
  };
}

function sheet(clientId: string | undefined, engagementId: string | undefined): CustomSheet {
  return {
    schemaVersion: '1.0',
    kind: 'sovereign.workpapers.custom-sheet',
    wpRef: 'WP-CUST-01',
    clientId: clientId ?? 'legacy',
    ...(engagementId !== undefined ? { engagementId } : {}),
    title: 'Cash',
    periodEnd: '2026-12-31',
    revision: 3,
    grid: { rowCount: 10, colCount: 4, frozenRows: 1, frozenCols: 0 },
    cells: {
      A1: { input: 'Cash lead', kind: 'text' },
      B1: { input: '161550.00', kind: 'number' },
    },
    columns: {},
    rows: {},
    review: {
      tickmarks: { B1: [{ tier: 'preparer', seatId: 'p1', role: 'preparer', atUtc: '2026-12-31T00:00:00Z' }] },
      notes: [{ noteId: 'n1', cell: 'B1', authorSeatId: 'r1', authorRole: 'reviewer', atUtc: '2026-12-31T00:00:00Z', text: 'Check ' + SSN, status: 'open' }],
      signOffs: { preparer: { seatId: 'p1', role: 'preparer', atUtc: '2026-12-31T00:00:00Z', sheetSha256: 'a'.repeat(64) } },
      lockedAfterPartnerSignOff: true,
    },
    tieBindings: [],
    ajeMappings: [],
    print: { orientation: 'portrait', paper: 'letter', fitToWidth: true, showFormulas: false, showTickmarks: true, showNotes: true, headerLines: [] },
    provenance: { createdBySeatId: 'p1', createdAtUtc: '2026-12-31T00:00:00Z', updatedBySeatId: 'p1', updatedAtUtc: '2026-12-31T00:00:00Z' },
  };
}

function multiClientStore(): WorkpapersStore {
  const store = createEmptyStore('CPA');
  return {
    ...store,
    clients: [
      { clientId: 'acme', displayName: 'Acme LLC SSN ' + SSN },
      { clientId: 'beta', displayName: 'Beta Inc' },
    ],
    trialBalance: [
      { accountCode: '1010', accountName: 'Cash ' + EIN, balanceCents: 100, clientId: 'acme', engagementId: 'acme-2026' },
      { accountCode: '1010', accountName: 'Cash', balanceCents: 200, clientId: 'beta', engagementId: 'beta-2026' },
      { accountCode: '1010', accountName: 'Legacy cash', balanceCents: 300 },
    ],
    engagements: [
      engagement({ engagementId: 'acme-2026', clientId: 'acme', year: 2026, locked: true }),
      engagement({ engagementId: 'beta-2026', clientId: 'beta', year: 2026, clientMetadata: { displayName: 'Beta Inc' } }),
      engagement({ engagementId: 'legacy-2025', year: 2025 }),
    ],
    customSheets: [
      sheet('acme', 'acme-2026'),
      { ...sheet('beta', 'beta-2026'), wpRef: 'WP-CUST-02', title: 'Beta cash' },
      { ...sheet(undefined, undefined), wpRef: 'WP-CUST-03', title: 'Legacy sheet', clientId: '' },
    ],
    tickmarks: [
      { tier: 'preparer', seatId: 'p1', role: 'preparer', atUtc: '2026-12-31T00:00:00Z', clientId: 'acme', engagementId: 'acme-2026' },
      { tier: 'reviewer', seatId: 'r1', role: 'reviewer', atUtc: '2026-12-31T00:00:00Z', clientId: 'beta', engagementId: 'beta-2026' },
      { tier: 'preparer', seatId: 'p9', role: 'preparer', atUtc: '2026-12-31T00:00:00Z' },
    ],
    reviewNotes: [
      { noteId: 'n-acme', cell: 'B1', authorSeatId: 'r1', authorRole: 'reviewer', atUtc: '2026-12-31T00:00:00Z', text: 'Acme ' + ROUTING, status: 'open', clientId: 'acme', engagementId: 'acme-2026' },
      { noteId: 'n-beta', cell: 'B1', authorSeatId: 'r2', authorRole: 'reviewer', atUtc: '2026-12-31T00:00:00Z', text: 'Beta', status: 'open', clientId: 'beta', engagementId: 'beta-2026' },
      { noteId: 'n-legacy', cell: 'A1', authorSeatId: 'r3', authorRole: 'reviewer', atUtc: '2026-12-31T00:00:00Z', text: 'Legacy', status: 'open' },
    ],
    sudSchedules: [
      { ironCurtainCents: 1, rolloverCents: 1, materialityCents: 0, clearlyTrivialCents: 0, ironCurtainMaterial: false, rolloverMaterial: false, materialityBreach: false, items: [], trivialItems: [], evaluation: 'PASS_UNADJUSTED_DIFFERENCES_IMMATERIAL', clientId: 'acme', engagementId: 'acme-2026' },
      { ironCurtainCents: 2, rolloverCents: 2, materialityCents: 0, clearlyTrivialCents: 0, ironCurtainMaterial: false, rolloverMaterial: false, materialityBreach: false, items: [], trivialItems: [], evaluation: 'PASS_UNADJUSTED_DIFFERENCES_IMMATERIAL', clientId: 'beta', engagementId: 'beta-2026' },
    ],
  };
}

describe('Client-file YoY binder, isolation, archive, and changelog delta', () => {
  it('lists client engagements and years deterministically and excludes untagged legacy rows', () => {
    const store = multiClientStore();
    assert.deepEqual(listClientEngagements(store, 'acme').map((row) => row.engagementId), ['acme-2026']);
    assert.deepEqual(listClientYears(store, 'acme'), [2026]);
    assert.deepEqual(listClientYears(store, 'beta'), [2026]);
    assert.equal(listClientEngagements(store, 'acme').some((row) => row.engagementId === 'legacy-2025'), false);
    assert.equal(listClientEngagements(store, 'acme', { includeUntagged: true }).some((row) => row.year === 2025), true);
    assert.equal(listClientEngagements(store, 'acme').some((row) => row.clientId === 'beta'), false);
  });

  it('never relabels another client and dual-key lookup refuses cross-client collisions', () => {
    const store = multiClientStore();
    const beta = listClientEngagements(store, 'beta')[0];
    assert.throws(
      () => assertNoCrossClientRelabel(beta, 'acme'),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'ACL_DENIED',
    );
    assert.equal(findDualKeyRecord(store.engagements ?? [], 'acme', 'beta-2026'), undefined);
    assert.equal(findDualKeyRecord(store.engagements ?? [], 'beta', 'beta-2026')?.clientId, 'beta');
    const collided = {
      ...store,
      engagements: [
        ...(store.engagements ?? []),
        engagement({ engagementId: 'acme-2027', clientId: 'beta', year: 2027 }),
      ],
    };
    const rolled = rolloverEngagementBinder(collided, { clientId: 'acme', sourceYear: 2026, targetYear: 2027 });
    assert.equal(rolled.idempotent, false);
    assert.equal(rolled.engagement.clientId, 'acme');
    assert.equal(listClientEngagements(rolled.store, 'beta').some((row) => row.engagementId === 'acme-2027' && row.clientId === 'beta'), true);
  });

  it('rolls a binder forward idempotently, strips templates, carries RE, and leaves the prior year immutable', () => {
    const store = multiClientStore();
    const priorBefore = JSON.stringify(listClientEngagements(store, 'acme')[0]);
    const first = rolloverClientEngagementYear(store, { clientId: 'acme', sourceYear: 2026 });
    assert.equal(first.idempotent, false);
    assert.equal(first.engagement.year, 2027);
    assert.equal(first.engagement.clientMetadata.displayName, 'Client');
    assert.deepEqual(first.engagement.permanentFileRefs, ['PF-LETTER']);
    assert.equal(first.engagement.openingBalances.find((row) => row.accountCode === '3900')?.balanceCents, -16_155_000);
    assert.equal(first.engagement.openingBalances.find((row) => row.accountCode === '4000')?.balanceCents, 0);
    assert.equal(first.engagement.rolloverAuditTrail?.openingRetainedEarningsCents, -16_155_000);
    const rolledSheet = (first.store.customSheets ?? []).find((row) => row.engagementId === 'acme-2027');
    assert.ok(rolledSheet);
    assert.equal(sheetHasPriorYearClientState(rolledSheet), false);
    assert.equal(rolledSheet.cells['B1']?.kind, 'blank');
    assert.equal(JSON.stringify(listClientEngagements(first.store, 'acme').find((row) => row.year === 2026)), priorBefore);
    const second = rolloverEngagementBinder(first.store, { clientId: 'acme', sourceYear: 2026, targetYear: 2027 });
    assert.equal(second.idempotent, true);
    assert.equal(second.engagement.engagementId, first.engagement.engagementId);
    assert.equal(second.engagement.contentSha256, first.engagement.contentSha256);
    assert.equal((second.store.customSheets ?? []).filter((row) => row.engagementId === 'acme-2027').length, 1);
    assert.throws(
      () => rolloverEngagementBinder(store, { clientId: 'acme', sourceYear: 2024 }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'NOT_FOUND',
    );
    assert.throws(
      () => rolloverEngagementBinder(store, { clientId: 'acme', sourceYear: 2026, targetYear: 2026 }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
    );
  });

  it('migrates stores additively while preserving unknown fields', () => {
    const migrated = migrateWorkpapersStore({
      schemaVersion: '1.0.0',
      firmName: 'CPA',
      clients: [],
      extraFutureField: { keep: true },
      engagements: [{ engagementId: 'acme-2026', year: 2026, mystery: 7 }],
    });
    assert.equal(migrated['schemaVersion'], '1.1.0');
    assert.deepEqual(migrated['extraFutureField'], { keep: true });
    assert.equal((migrated['engagements'] as { mystery: number }[])[0]?.mystery, 7);
    assert.throws(
      () => migrateWorkpapersStore(null),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
    );
    assert.throws(
      () => migrateWorkpapersStore({ schemaVersion: '2.0.0' }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'INVALID_INPUT',
    );
  });

  it('exports a masked SHA-256 archive, verifies it, and fails closed on unknown clients, tamper, and PII leaks', () => {
    const store = multiClientStore();
    const archive = exportClientWorkpapersArchive(store, 'acme');
    const raw = JSON.stringify(archive);
    assert.equal(raw.includes(SSN), false);
    assert.equal(raw.includes(EIN), false);
    assert.equal(raw.includes('021000021'), false);
    assert.equal(verifyClientWorkpapersArchive(archive).clientId, 'acme');
    assert.throws(
      () => exportClientWorkpapersArchive(store, 'missing'),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'NOT_FOUND',
    );
    const tampered = { ...archive, artifacts: archive.artifacts.map((row, i) => i === 0 ? { ...row, sha256: '0'.repeat(64) } : row) };
    assert.throws(
      () => verifyClientWorkpapersArchive(tampered),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'ARCHIVE_TAMPERED',
    );
    const leaked = exportClientWorkpapersArchive(store, 'acme', { mask: false });
    const maskedLie = { ...leaked, masked: true };
    assert.throws(
      () => verifyClientWorkpapersArchive(maskedLie),
      (e: unknown) => e instanceof WorkpapersError && (e.code === 'PII_UNMASKED' || e.code === 'ARCHIVE_TAMPERED'),
    );
    assert.throws(
      () => verifyClientWorkpapersArchive({ schema: 'nope' }),
      (e: unknown) => e instanceof WorkpapersError && e.code === 'SCHEMA_MISMATCH',
    );
  });

  it('computes an offline multi-version changelog delta and dismisses What\'s New outside vault paths', async () => {
    const markdown = [
      '# Changelog',
      '## Unreleased',
      '### Features',
      '- skip me',
      '## [0.3.0] - 2026-12-26',
      '### Features',
      '- Binder rollover',
      '### Bug fixes',
      '- Isolation fix',
      '### Tax-law updates',
      '- None',
      '## [0.2.0] - 2026-12-20',
      '### Features',
      '- Sheets',
      '## [0.1.0] - 2026-12-01',
      '### Features',
      '- Initial',
    ].join('\n');
    const delta = computeChangelogDelta({ currentVersion: '0.1.0', targetVersion: '0.3.0', changelogText: markdown });
    assert.deepEqual(delta.versions, ['0.3.0', '0.2.0']);
    assert.deepEqual(delta.features, ['Binder rollover', 'Sheets']);
    assert.deepEqual(delta.bugFixes, ['Isolation fix']);
    const offline = checkForUpdateOffline({ currentVersion: '0.1.0', targetVersion: '0.3.0', changelogText: markdown });
    assert.equal(offline.network, false);
    assert.equal(offline.updateAvailable, true);
    const current = checkForUpdateOffline({ currentVersion: '0.3.0', targetVersion: '0.3.0', changelogText: markdown });
    assert.equal(current.updateAvailable, false);
    const fromDisk = checkForUpdateOffline();
    assert.equal(fromDisk.network, false);
    assert.equal(fromDisk.currentVersion, '0.2.0');

    const dir = mkdtempSync(join(tmpdir(), 'swp-whats-new-'));
    try {
      const changelogPath = join(dir, 'CHANGELOG.md');
      writeFileSync(changelogPath, markdown);
      const fromPath = checkForUpdateOffline({ changelogPath, currentVersion: '0.1.0' });
      assert.equal(fromPath.targetVersion, '0.3.0');
      const statePath = join(dir, 'whats-new-state.json');
      assert.equal(shouldShowWhatsNew(statePath, '0.2.0'), true);
      dismissWhatsNew(statePath, '0.2.0');
      assert.equal(shouldShowWhatsNew(statePath, '0.2.0'), false);
      assert.throws(
        () => dismissWhatsNew(join(dir, '.sovereign', 'vault', 'state.json'), '0.2.0'),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'PATH_TRAVERSAL',
      );
      assert.throws(
        () => dismissWhatsNew(join(dir, '.env'), '0.2.0'),
        (e: unknown) => e instanceof WorkpapersError && e.code === 'PATH_TRAVERSAL',
      );
      const cliChangelogPath = join(dir, 'cli-CHANGELOG.md');
      writeFileSync(cliChangelogPath, markdown);
      const cli = await runCli(['check-update', '--from', '0.1.0', '--to', '0.3.0', '--changelog', cliChangelogPath]);
      assert.equal(cli.exitCode, 0);
      assert.match(cli.stdout, /"network": false/);
      assert.equal(readFileSync(changelogPath, 'utf8').includes('Binder rollover'), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
