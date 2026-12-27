import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  getActiveLicenseStatus,
  loadLicensePublicKey,
  resolveLicensePublicKey,
  startWorkpapersServer,
  verifyLicenseEntitlement,
} from '../src/index.ts';
import {
  embeddedLicensePublicKeyBytes,
  embeddedLicensePublicKeySha256,
  rawEd25519PublicKeyToSpki,
} from '../src/support/license-public-key.ts';
import { licenseKeyFingerprint } from '../src/support/license-store.ts';
import {
  readVerifiedLicenseMeta,
  skuCoversWorkpapers,
  updateWindowThrough,
} from '../src/support/product-entitlement.ts';
import { renderLicensePanel } from '../src/ui/license-panel.ts';

const pair = generateKeyPairSync('ed25519');
const PUBLIC_RAW = String(pair.publicKey.export({ format: 'jwk' }).x);
const other = generateKeyPairSync('ed25519');

function b64u(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function makeKey(payload: Record<string, unknown>, privateKey: KeyObject = pair.privateKey): string {
  const body = `SOV1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${sign(null, Buffer.from(body, 'ascii'), privateKey).toString('base64url')}`;
}

const BASE = {
  licenseId: 'lic_workpapers_1',
  accountEmail: 'buyer@example.com',
  productSku: 'sovereign-workpapers',
  tier: 'standard',
  seats: 3,
  modules: ['sovereign-workpapers', 'sovereign-suite'],
  issuedAt: 1_766_707_200,
  expiresAt: null,
  kind: 'paid',
  note: 'offline fixture',
  license_type: 'perpetual_snapshot',
  entitled_through: '2025-12-26',
  snapshot_branch: '0.1',
};

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'swp-license-'));
}

describe('license public key resolution', () => {
  it('embeds the production key, converts SPKI, and honors file then env overrides', () => {
    assert.equal(EMBEDDED_LICENSE_PUBLIC_KEY, '_iYZmfKxGXABBr_iJ0CnDiTjaQaJOW7SZn9J50yg6LQ');
    const raw = embeddedLicensePublicKeyBytes();
    assert.equal(raw.length, 32);
    const spki = rawEd25519PublicKeyToSpki(raw);
    assert.equal(spki.subarray(0, 12).toString('hex'), '302a300506032b6570032100');
    assert.equal(loadLicensePublicKey(EMBEDDED_LICENSE_PUBLIC_KEY)?.asymmetricKeyType, 'ed25519');
    assert.equal(embeddedLicensePublicKeySha256().length, 64);
    assert.equal(resolveLicensePublicKey(), EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(resolveLicensePublicKey(undefined, PUBLIC_RAW), PUBLIC_RAW);
    assert.equal(resolveLicensePublicKey(undefined, '  '), EMBEDDED_LICENSE_PUBLIC_KEY);
    const dir = tmpDir();
    try {
      const file = join(dir, 'pub.txt');
      writeFileSync(file, `  ${PUBLIC_RAW}\n`);
      assert.equal(resolveLicensePublicKey(file, 'env-should-lose'), PUBLIC_RAW);
      assert.equal(resolveLicensePublicKey(join(dir, 'missing.txt'), PUBLIC_RAW), PUBLIC_RAW);
      writeFileSync(join(dir, 'empty.txt'), '   \n');
      assert.equal(resolveLicensePublicKey(join(dir, 'empty.txt')), EMBEDDED_LICENSE_PUBLIC_KEY);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a test-signed key against the embedded production key', () => {
    const wellFormed = makeKey(BASE);
    const verified = verifyLicenseEntitlement(wellFormed, EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(verified.ok, false);
    if (!verified.ok) assert.equal(verified.reason, 'bad_signature');
  });
});

describe('workpapers SKU gating and 2-year update window', () => {
  it('accepts workpapers and bundle SKUs and computes the early-adopter window', () => {
    assert.equal(skuCoversWorkpapers('sovereign-workpapers'), true);
    assert.equal(skuCoversWorkpapers('sovereign-suite'), true);
    assert.equal(skuCoversWorkpapers('sovereign-payroll'), false);
    const key = makeKey(BASE);
    const meta = readVerifiedLicenseMeta(key);
    const verified = verifyLicenseEntitlement(key, PUBLIC_RAW);
    assert.equal(verified.ok, true);
    if (!verified.ok || meta === null) return;
    assert.equal(meta.seats, 3);
    assert.equal(updateWindowThrough(verified.entitlement, meta), '2027-12-26');
  });
});

describe('license activation store', () => {
  it('activates a key, stores no email, and falls back after the update window', () => {
    const dir = tmpDir();
    try {
      const status = activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      assert.equal(status.status, 'active');
      assert.equal(status.productSku, 'sovereign-workpapers');
      assert.equal(status.seats, 3);
      assert.equal(JSON.stringify(status).includes('buyer@example.com'), false);
      assert.equal(JSON.stringify(status).includes(makeKey(BASE)), false);
      const onDisk = readFileSync(join(dir, 'license-activation.json'), 'utf8');
      assert.equal(onDisk.includes('buyer@example.com'), false);
      assert.equal(onDisk.includes('accountEmail'), false);
      assert.match(onDisk, /"seats": 3/);
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW, '2027-12-26').status, 'active');
      const lapsed = getActiveLicenseStatus(dir, PUBLIC_RAW, '2027-12-27');
      assert.equal(lapsed.status, 'perpetual-fallback');
      assert.equal(deactivateLicenseKey(dir).status, 'community');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on invalid, wrong-SKU, and tampered activations', () => {
    const dir = tmpDir();
    try {
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'community');
      assert.throws(() => activateLicenseKey(dir, 'SOV1.bad.sig', PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, '   ', PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey({ ...BASE, productSku: 'sovereign-payroll' }), PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey(BASE, other.privateKey), PUBLIC_RAW));
      activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({ licenseKey: 'SOV1.tampered.sig' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), '{');
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({ nope: true }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      assert.equal(getActiveLicenseStatus(dir, null).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({
        licenseKey: makeKey(BASE), keyFingerprint: 'deadbeefdeadbeef',
      }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('swp license CLI and UI', () => {
  it('prints community status and activates without echoing secrets', async () => {
    const dir = tmpDir();
    const pub = join(dir, 'pub.txt');
    writeFileSync(pub, PUBLIC_RAW);
    try {
      const status = await runCli(['license', 'status', '--dir', dir]);
      assert.equal(status.exitCode, 0);
      assert.equal((JSON.parse(status.stdout) as { status: string }).status, 'community');
      const key = makeKey(BASE);
      const activated = await runCli(['license', 'activate', key, '--dir', dir, '--public-key-file', pub]);
      assert.equal(activated.exitCode, 0);
      assert.equal(activated.stdout.includes(key), false);
      assert.equal(activated.stdout.includes('buyer@example.com'), false);
      assert.match(activated.stdout, /"status": "active"/);
      const viaKey = await runCli(['license', 'activate', '--key', key, '--dir', dir, '--public-key-file', pub]);
      assert.equal(viaKey.exitCode, 0);
      const keyFile = join(dir, 'license.key');
      writeFileSync(keyFile, `${key}\n`);
      assert.equal((await runCli(['license', 'activate', '--file', keyFile, '--dir', dir, '--public-key-file', pub])).exitCode, 0);
      assert.equal((await runCli(['license', 'activate', '--license-file', keyFile, '--dir', dir, '--public-key-file', pub])).exitCode, 0);
      const viaStdin = await runCli(
        ['license', 'activate', '--stdin', '--dir', dir, '--public-key-file', pub],
        { readStdin: () => Promise.resolve(`${key}\n`) },
      );
      assert.equal(viaStdin.exitCode, 0);
      const embedded = await runCli(['license', 'activate', key, '--dir', dir]);
      assert.equal(embedded.exitCode, 1);
      assert.match(embedded.stderr, /bad_signature/);
      assert.equal(embedded.stderr.includes(key), false);
      const text = await runCli(['license', 'status', '--dir', dir, '--public-key-file', pub, '--as-of', '2027-12-27']);
      assert.equal(text.exitCode, 0);
      assert.match(text.stdout, /perpetual-fallback/);
      assert.equal((await runCli(['license', 'activate', '--dir', dir, '--public-key-file', pub])).exitCode, 1);
      assert.equal((await runCli(['license', 'revoke', '--dir', dir])).exitCode, 1);
      const cleared = await runCli(['license', 'deactivate', '--dir', dir]);
      assert.equal(cleared.exitCode, 0);
      assert.equal((JSON.parse(cleared.stdout) as { status: string }).status, 'community');
      const help = await runCli(['--help']);
      assert.match(help.stdout, /license status/);
      assert.equal(licenseKeyFingerprint(key).length, 16);
      writeFileSync(join(dir, 'license-activation.json'), '{');
      const tampered = await runCli(['license', 'status', '--dir', dir, '--public-key-file', pub]);
      assert.equal(tampered.exitCode, 1);
      assert.equal((JSON.parse(tampered.stdout) as { status: string }).status, 'tampered');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serves CSRF-protected /api/license activation without returning the raw key', async () => {
    const dir = tmpDir();
    const server = await startWorkpapersServer({ dataDir: dir, port: 0, licensePublicKey: PUBLIC_RAW });
    try {
      const html = await (await fetch(server.url)).text();
      assert.equal((await fetch(`${server.url}/favicon.ico`)).status, 204);
      assert.match(html, /License &amp; Updates/);
      assert.match(html, /rel="icon"/);
      assert.match(html, /Activate Offline/);
      assert.match(html, /name="licenseKey"/);
      assert.match(html, /Community \/ Free/);
      const panel = html.slice(html.indexOf('license-updates'));
      assert.equal(panel.includes('\u2014'), false);
      const before = await (await fetch(`${server.url}/api/license`)).json() as { status: string };
      assert.equal(before.status, 'community');
      const key = makeKey(BASE);
      const denied = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
        body: JSON.stringify({ licenseKey: key }),
      });
      assert.equal(denied.status, 403);
      const act = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: key }),
      });
      assert.equal(act.status, 200);
      const activated = await act.json() as { status: string; keyFingerprint: string };
      assert.equal(activated.status, 'active');
      assert.equal(JSON.stringify(activated).includes(key), false);
      assert.equal(JSON.stringify(activated).includes('buyer@example.com'), false);
      const afterHtml = await (await fetch(server.url)).text();
      assert.equal(afterHtml.includes(key), false);
      assert.equal(afterHtml.includes('buyer@example.com'), false);
      const after = await (await fetch(`${server.url}/api/license`)).json() as { status: string };
      assert.equal(after.status, 'active');
      const badKey = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: 'SOV1.bad.sig' }),
      });
      assert.equal(badKey.status, 400);
      const cleared = await fetch(`${server.url}/api/license`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(cleared.status, 200);
      assert.equal(((await cleared.json()) as { status: string }).status, 'community');
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renders community, perpetual, and tampered panel copy without em dashes', () => {
    const html = renderLicensePanel();
    assert.match(html, /Community \/ Free/);
    assert.equal(html.includes('\u2014'), false);
    const perpetual = renderLicensePanel({
      status: 'perpetual-fallback',
      tier: 'standard',
      seats: 2,
      modules: [],
      licenseType: 'perpetual_snapshot',
      entitledThrough: '2025-12-26',
      updatesUntil: '2025-12-26',
      snapshotBranch: '0.1',
      productSku: 'sovereign-workpapers',
      issuedAt: '2025-12-26',
      keyFingerprint: 'abcd',
      activatedAt: '2026-01-01T00:00:00.000Z',
      perpetualFallbackGuaranteed: true,
      notice: 'fallback',
    });
    assert.match(perpetual, /perpetual fallback/);
  });
});
