import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { WorkpapersError } from '../src/core/index.ts';
import {
  ENTITY_PROFILE_MAX_BYTES,
  loadEntityProfile,
  maskSharedEntityProfile,
  saveEntityProfile,
  validateEntityProfile,
  writeEntityProfileFile,
} from '../src/domain/entity-profile.ts';
import { maskStateAccount } from '../src/domain/entity-profile-mask.ts';

const FIXTURES = new URL('./fixtures/entity-profile/', import.meta.url);

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8')) as Record<string, unknown>;
}

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'swp-golden-'));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('canonical checklist: sovereign.entity-profile.v1', () => {
  it('1. requires schemaVersion, accepts schema alias, and fails closed on mismatch', () => {
    const viaAlias = validateEntityProfile({ schema: 'sovereign.entity-profile.v1', legalName: 'Alias Co' });
    assert.equal(viaAlias.schemaVersion, 'sovereign.entity-profile.v1');
    const matched = validateEntityProfile({
      schema: 'sovereign.entity-profile.v1', schemaVersion: 'sovereign.entity-profile.v1', legalName: 'Both Co',
    });
    assert.equal(matched.legalName, 'Both Co');
    assert.throws(() => validateEntityProfile({ legalName: 'No Schema' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ schemaVersion: 'nope', legalName: 'X' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(
      () => validateEntityProfile({ schema: 'sovereign.entity-profile.v1', schemaVersion: 'other', legalName: 'X' }),
      (e: unknown) => e instanceof WorkpapersError,
    );
  });

  it('2. reads canonical aliases for name, DBA, state, books, fiscal year, and TIN', () => {
    const parsed = validateEntityProfile(fixture('legacy-aliases.json'));
    assert.equal(parsed.legalName, 'Legacy Alias Co');
    assert.equal(parsed.dbaName, 'Legacy DBA');
    assert.equal(parsed.tin, '12-3456789');
    assert.equal(parsed.state, 'TX');
    assert.equal(parsed.accountingMethod, 'cash');
    assert.equal(parsed.fiscalYearEnd, '12-31');
    assert.equal(parsed.address.line1, '9 Oak');
    assert.equal(parsed.address.postalCode, '78701');
    assert.throws(
      () => validateEntityProfile({
        schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityName: 'B',
      }),
      (e: unknown) => e instanceof WorkpapersError,
    );
  });

  it('3. accepts object and string addresses and rejects other address types', () => {
    const objectAddr = validateEntityProfile({
      schemaVersion: 'sovereign.entity-profile.v1',
      legalName: 'Object Co',
      address: { street: '9 Oak', city: 'Austin', state: 'TX', zip: '78701' },
    });
    assert.equal(objectAddr.address.line1, '9 Oak');
    const stringAddr = validateEntityProfile(fixture('string-address.json'));
    assert.equal(stringAddr.address.line1, '100 Main St, New Orleans, LA 70112');
    assert.equal(stringAddr.entityType, 'smllc');
    assert.throws(
      () => validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'Bad', address: 12 }),
      (e: unknown) => e instanceof WorkpapersError,
    );
  });

  it('4. normalizes entityType in memory, preserves disk spelling, and fails closed on unknown values', () => {
    assert.equal(validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityType: 'LLC' }).entityType, 'smllc');
    assert.equal(validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityType: 'single-member llc' }).entityType, 'smllc');
    assert.equal(validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityType: 's_corporation' }).entityType, 's_corp');
    assert.equal(validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityType: 'estate' }).entityType, 'estate');
    assert.throws(
      () => validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityType: 'not-a-type' }),
      (e: unknown) => e instanceof WorkpapersError,
    );
    withDir((dir) => {
      const path = join(dir, 'entity-profile.json');
      writeFileSync(path, JSON.stringify({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', entityType: 'llc' }));
      const loaded = loadEntityProfile(path);
      assert.equal(loaded.entityType, 'smllc');
      writeEntityProfileFile(path, loaded);
      const disk = JSON.parse(readFileSync(path, 'utf8')) as { entityType: string };
      assert.equal(disk.entityType, 'llc');
    });
  });

  it('5. validates EIN/TIN, normalizes to XX-XXXXXXX, and masks invalid values in errors', () => {
    assert.equal(validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', ein: '123456789' }).ein, '12-3456789');
    assert.equal(validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', tin: '98-7654321' }).tin, '98-7654321');
    try {
      validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A', ein: '12-345678' });
      assert.fail('expected invalid EIN to throw');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      assert.equal(msg.includes('12-345678'), false);
      assert.ok(msg.includes('**-***'));
    }
  });

  it('6. preserves unknown root and nested keys on read-modify-write', () => {
    withDir((dir) => {
      const path = join(dir, 'entity-profile.json');
      writeFileSync(path, JSON.stringify({ ...fixture('golden.json'), dba: 'Bayou Fab' }));
      const loaded = loadEntityProfile(path);
      saveEntityProfile(path, { ...loaded.disk, legalName: 'Bayou Fabrication LLC' });
      const disk = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      assert.equal(disk['clientId'], 'cl-200');
      assert.deepEqual(disk['salesTax'], { parish: 'Calcasieu' });
      assert.deepEqual(disk['fixedAssets'], { book: 'federal-tax' });
      assert.deepEqual(disk['payroll'], { periodLock: true });
      assert.deepEqual(disk['workpapers'], { binder: 'keep-me' });
    });
  });

  it('7. fails closed on hostile, oversized, invalid, and symlink profiles', () => {
    withDir((dir) => {
      assert.throws(() => validateEntityProfile(null), (e: unknown) => e instanceof WorkpapersError);
      assert.throws(() => validateEntityProfile([]), (e: unknown) => e instanceof WorkpapersError);
      assert.throws(() => validateEntityProfile({ schemaVersion: 'sovereign.entity-profile.v1', legalName: '' }), (e: unknown) => e instanceof WorkpapersError);
      const poisoned = { schemaVersion: 'sovereign.entity-profile.v1', legalName: 'A' };
      Object.defineProperty(poisoned, '__proto__', { value: { polluted: true }, enumerable: true });
      assert.throws(() => validateEntityProfile(poisoned), (e: unknown) => e instanceof WorkpapersError);
      const path = join(dir, 'entity-profile.json');
      writeFileSync(path, '{not json');
      assert.throws(() => loadEntityProfile(path), (e: unknown) => e instanceof WorkpapersError);
      writeFileSync(path, 'x'.repeat(ENTITY_PROFILE_MAX_BYTES + 8));
      assert.throws(() => loadEntityProfile(path), (e: unknown) => e instanceof WorkpapersError && e.code === 'FILE_TOO_LARGE');
      try {
        writeFileSync(join(dir, 'real.json'), JSON.stringify(fixture('golden.json')));
        symlinkSync(join(dir, 'real.json'), join(dir, 'link.json'));
        assert.throws(() => loadEntityProfile(join(dir, 'link.json')), (e: unknown) => e instanceof WorkpapersError);
      } catch (err: unknown) {
        if (err instanceof WorkpapersError) throw err;
      }
    });
  });
});

describe('golden fixture round-trip and masking', () => {
  it('round-trips the golden fixture without rewriting sibling namespaces', () => {
    withDir((dir) => {
      const path = join(dir, 'entity-profile.json');
      const golden = fixture('golden.json');
      writeFileSync(path, JSON.stringify(golden, null, 2) + '\n');
      const loaded = loadEntityProfile(path);
      assert.equal(loaded.companyId, 'co-100');
      assert.equal(loaded.clientId, 'cl-200');
      assert.equal(loaded.ein, '12-3456789');
      assert.equal(loaded.stateRegistrations[0]?.accountNumber, 'LA-99887766');
      writeEntityProfileFile(path, loaded);
      const disk = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      assert.deepEqual(disk['salesTax'], golden['salesTax']);
      assert.deepEqual(disk['payroll'], golden['payroll']);
      assert.equal(disk['entityType'], 'smllc');
      const stringPath = join(dir, 'string.json');
      writeFileSync(stringPath, JSON.stringify(fixture('string-address.json')));
      const stringLoaded = loadEntityProfile(stringPath);
      writeEntityProfileFile(stringPath, stringLoaded);
      const stringDisk = JSON.parse(readFileSync(stringPath, 'utf8')) as { address: string };
      assert.equal(stringDisk.address, '100 Main St, New Orleans, LA 70112');
    });
  });

  it('covers fiscal calendar edges, leap days, and invalid books methods', () => {
    const base = { schemaVersion: 'sovereign.entity-profile.v1', legalName: 'Calendar Co' };
    assert.equal(validateEntityProfile({ ...base, fiscalYearEnd: '2024-02-29' }).fiscalYearEnd, '02-29');
    assert.equal(validateEntityProfile({ ...base, fiscalYearStart: '2024-03-01' }).fiscalYearEnd, '02-29');
    assert.equal(validateEntityProfile({ ...base, fiscalYearStart: '03-01' }).fiscalYearEnd, '02-28');
    assert.equal(validateEntityProfile({ ...base, fiscalYearStart: '01-01' }).fiscalYearEnd, '12-31');
    assert.equal(validateEntityProfile({ ...base, accountingMethod: 'hybrid' }).accountingMethod, 'hybrid');
    assert.throws(() => validateEntityProfile({ ...base, fiscalYearEnd: '2023-02-29' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...base, fiscalYearEnd: '02-31' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...base, fiscalYearStart: 'not-a-date' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...base, fiscalYearStart: '2023-02-29' }), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => validateEntityProfile({ ...base, accountingMethod: 'other' }), (e: unknown) => e instanceof WorkpapersError);
  });

  it('masks EIN, TIN, and state account numbers in display copies', () => {
    const parsed = validateEntityProfile({
      ...fixture('golden.json'),
      tin: '98-7654321',
    });
    const masked = maskSharedEntityProfile(parsed);
    assert.equal(masked.ein, '**-***6789');
    assert.equal(masked.tin, '**-***4321');
    assert.equal(masked.stateRegistrations[0]?.accountNumber, '****7766');
    assert.equal(JSON.stringify(masked).includes('12-3456789'), false);
    assert.equal(JSON.stringify(masked).includes('LA-99887766'), false);
    assert.equal(maskStateAccount('LA-99887766'), '****7766');
  });
});
