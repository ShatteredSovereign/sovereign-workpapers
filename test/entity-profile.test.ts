import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { WorkpapersError } from '../src/core/index.ts';
import { runCli } from '../src/cli/main.ts';
import {
  importEntityProfileFile,
  initStore,
  loadEntityProfile,
  loadStore,
  maskEinTin,
  maskProfileText,
  maskedProfileMessage,
  validateEntityProfile,
} from '../src/index.ts';
import { ENTITY_PROFILE_MAX_BYTES } from '../src/domain/entity-profile.ts';
import { startWorkpapersServer } from '../src/ui/index.ts';

const EIN = '12-3456789';
const PROFILE = {
  schemaVersion: 'sovereign.entity-profile.v1',
  legalName: 'Acme Holdings LLC',
  dbaName: 'Acme',
  ein: EIN,
  entityType: 'LLC',
  fiscalYearEnd: '12-31',
  accountingMethod: 'accrual',
  address: { line1: '100 Main St', line2: 'Suite 2', city: 'Austin', state: 'TX', postalCode: '78701' },
  phone: '512-555-0100',
  email: 'books@acme.example',
};

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'swp-profile-'));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function writeProfile(dir: string, body: unknown, name = 'entity-profile.json'): string {
  const path = join(dir, name);
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body));
  return path;
}

describe('sovereign.entity-profile.v1 reader and importer', () => {
  it('loads a valid profile and masks EIN in summaries', () => {
    withDir((dir) => {
      const path = writeProfile(dir, PROFILE);
      const loaded = loadEntityProfile(path);
      assert.equal(loaded.legalName, 'Acme Holdings LLC');
      assert.equal(loaded.address.line1, '100 Main St');
      assert.equal(maskEinTin(EIN), '**-***6789');
      initStore(dir);
      const summary = importEntityProfileFile(dir, 'acme', path);
      assert.equal(summary.maskedEin, '**-***6789');
      assert.equal(JSON.stringify(summary).includes(EIN), false);
      assert.equal(loadStore(dir).clients[0]?.entityProfile?.ein, EIN);
    });
  });

  it('accepts street/zip aliases and schema tag', () => {
    const loaded = validateEntityProfile({
      schema: 'sovereign.entity-profile.v1',
      legalName: 'Beta Inc',
      address: { street: '9 Oak', city: 'Dallas', state: 'tx', zip: '75201' },
    });
    assert.equal(loaded.address.line1, '9 Oak');
    assert.equal(loaded.address.postalCode, '75201');
    assert.equal(loaded.address.state, 'TX');
  });

  it('rejects unknown schema, invalid JSON, oversized files, directories, and pollution keys', () => {
    withDir((dir) => {
      assert.throws(() => validateEntityProfile({ ...PROFILE, schemaVersion: 'v0' }), (e: unknown) => e instanceof WorkpapersError);
      assert.throws(() => loadEntityProfile(writeProfile(dir, '{bad', 'bad.json')), (e: unknown) => e instanceof WorkpapersError);
      const huge = join(dir, 'huge.json');
      writeFileSync(huge, '{"pad":"' + 'x'.repeat(ENTITY_PROFILE_MAX_BYTES) + '"}');
      assert.throws(() => loadEntityProfile(huge), (e: unknown) => e instanceof WorkpapersError && e.code === 'FILE_TOO_LARGE');
      const folder = join(dir, 'as-dir');
      mkdirSync(folder);
      assert.throws(() => loadEntityProfile(folder), (e: unknown) => e instanceof WorkpapersError);
      assert.throws(() => loadEntityProfile(join(dir, 'missing.json')), (e: unknown) => e instanceof WorkpapersError);
      assert.throws(
        () => validateEntityProfile({
          schemaVersion: 'sovereign.entity-profile.v1',
          legalName: 'X',
          address: { line1: '1 Main', city: 'Austin', state: 'TX', postalCode: '78701' },
          prototype: { polluted: true },
        }),
        (e: unknown) => e instanceof WorkpapersError,
      );
    });
  });

  it('rejects symlinked profile paths when the platform can create them', () => {
    withDir((dir) => {
      const target = writeProfile(dir, PROFILE, 'real.json');
      const link = join(dir, 'link.json');
      try { symlinkSync(target, link); } catch { return; }
      assert.throws(() => loadEntityProfile(link), (e: unknown) => e instanceof WorkpapersError && e.code === 'SYMLINK_REJECTED');
    });
  });

  it('masks EIN in validation errors that echo the raw value', () => {
    try {
      validateEntityProfile({ ...PROFILE, ein: '12-3456789', email: 'not-an-email' });
      assert.fail('expected invalid email');
    } catch (err: unknown) {
      assert.ok(err instanceof WorkpapersError);
      assert.equal(err.message.includes(EIN), false);
    }
    assert.equal(maskEinTin('12'), '**-*******');
    assert.equal(maskProfileText('EIN 12-3456789 SSN 123-45-6789 TIN 123456789').includes('6789'), true);
    assert.equal(maskedProfileMessage('bad 12-3456789').includes('12-3456789'), false);
    assert.throws(() => validateEntityProfile({ ...PROFILE, ein: '12' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...PROFILE, fiscalYearEnd: '13-40' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...PROFILE, accountingMethod: 'hybrid' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...PROFILE, address: { ...PROFILE.address, state: 'Texas' } }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile('nope'), (e: unknown) => e instanceof WorkpapersError);
  });
});

describe('CLI and UI entity-profile import', () => {
  it('imports via swp profile import and --entity-profile on engagement-create', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-profile-cli-'));
    try {
      assert.equal((await runCli(['init', '--dir', dir, '--firm', 'CPA'])).exitCode, 0);
      const path = writeProfile(dir, PROFILE);
      const imported = await runCli([
        'profile', 'import', path, '--dir', dir, '--seat', 'o1', '--allowed-clients', 'acme', '--client', 'acme',
      ]);
      assert.equal(imported.exitCode, 0);
      assert.equal(imported.stdout.includes(EIN), false);
      assert.match(imported.stdout, /\*\*-\*\*\*6789/);
      const created = await runCli([
        'engagement-create', '--dir', dir, '--seat', 'o1', '--allowed-clients', 'acme',
        '--client', 'acme', '--year', '2026', '--entity-profile', path,
      ]);
      assert.equal(created.exitCode, 0);
      assert.equal(created.stdout.includes(EIN), false);
      assert.match(created.stdout, /Acme/);
      assert.notEqual((await runCli(['profile', '--dir', dir, '--client', 'acme'])).exitCode, 0);
      assert.notEqual((await runCli(['ui', '--host', '0.0.0.0', '--no-open'])).exitCode, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads client metadata from the loopback UI without leaking a raw EIN', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-profile-ui-'));
    try {
      initStore(dir, 'CPA');
      const running = await startWorkpapersServer({
        dataDir: dir, port: 0, seat: { seatId: 'o1', role: 'owner', allowedClientIds: ['acme'] },
      });
      try {
        const html = await (await fetch(running.url)).text();
        assert.ok(html.includes('Entity Profile'));
        const before = await (await fetch(running.url + '/api/entity-profile?client=acme')).json() as { client: null };
        assert.equal(before.client, null);
        const posted = await fetch(running.url + '/api/entity-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: 'acme', ...PROFILE }),
        });
        const body = await posted.json() as { maskedEin: string; legalName: string };
        assert.equal(posted.status, 200);
        assert.equal(body.maskedEin, '**-***6789');
        assert.equal(JSON.stringify(body).includes(EIN), false);
        const listed = await (await fetch(running.url + '/api/clients')).json() as { clients: { entityProfile?: { maskedEin?: string; ein?: string } }[] };
        assert.equal(listed.clients[0]?.entityProfile?.maskedEin, '**-***6789');
        assert.equal(listed.clients[0]?.entityProfile?.ein, undefined);
        const got = await (await fetch(running.url + '/api/entity-profile?client=acme')).json() as { client: { entityProfile?: { maskedEin?: string } } };
        assert.equal(got.client.entityProfile?.maskedEin, '**-***6789');
        const csrf = await fetch(running.url + '/api/entity-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
          body: JSON.stringify({ clientId: 'acme', ...PROFILE }),
        });
        assert.equal(csrf.status, 403);
        const missingClient = await fetch(running.url + '/api/entity-profile');
        assert.equal(missingClient.status, 400);
        const nested = await fetch(running.url + '/api/entity-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: 'acme', profile: PROFILE }),
        });
        assert.equal(nested.status, 200);
        const noId = await fetch(running.url + '/api/entity-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(PROFILE),
        });
        assert.equal(noId.status, 400);
        const unknown = await fetch(running.url + '/api/entity-profile?client=ghost');
        assert.equal(unknown.status, 403);
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
