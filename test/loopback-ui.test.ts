import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { WorkpapersError } from '../src/core/index.ts';
import { cmdUi, shouldOpenBrowser, stopActiveUiServer } from '../src/cli/ui-launch.ts';
import {
  assertLoopbackHost,
  assertLoopbackOpenUrl,
  assertUiPort,
  browserLaunchPlan,
  isLoopbackHostHeader,
  loopbackUrl,
  openLoopbackBrowser,
  startWorkpapersServer,
} from '../src/ui/index.ts';
import { initStore } from '../src/index.ts';

describe('Loopback UI bind and browser launch hardening', () => {
  it('accepts loopback hosts and rejects non-loopback binds and open URLs', () => {
    assert.equal(assertLoopbackHost(undefined), '127.0.0.1');
    assert.equal(assertLoopbackHost('localhost'), '127.0.0.1');
    assert.equal(assertLoopbackHost('::1'), '::1');
    assert.equal(assertUiPort('0'), 0);
    assert.throws(() => assertLoopbackHost('0.0.0.0'), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => assertLoopbackHost('192.168.1.9'), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => assertUiPort('70000'), (e: unknown) => e instanceof WorkpapersError);
    assert.equal(assertLoopbackOpenUrl('http://127.0.0.1:8765/'), 'http://127.0.0.1:8765/');
    assert.throws(() => assertLoopbackOpenUrl('http://example.com/'), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => assertLoopbackOpenUrl('https://127.0.0.1:8765/'), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => assertLoopbackOpenUrl('http://127.0.0.1:0/'), (e: unknown) => e instanceof WorkpapersError);
    assert.equal(assertLoopbackOpenUrl('http://[::1]:8765/'), 'http://[::1]:8765/');
    assert.equal(loopbackUrl('::1', 8765), 'http://[::1]:8765');
    assert.equal(isLoopbackHostHeader(undefined), false);
    assert.equal(isLoopbackHostHeader(''), false);
    assert.equal(isLoopbackHostHeader('127.0.0.1:8765'), true);
    assert.equal(isLoopbackHostHeader('[::1]:8765'), true);
    assert.equal(isLoopbackHostHeader('example.com'), false);
    assert.throws(() => assertLoopbackHost(''), (e: unknown) => e instanceof WorkpapersError);
    assert.throws(() => assertUiPort('1.5'), (e: unknown) => e instanceof WorkpapersError);
  });

  it('builds shell-free detached launch plans for Ubuntu, macOS, and Windows', () => {
    const linux = browserLaunchPlan('http://127.0.0.1:8765/', 'linux');
    const mac = browserLaunchPlan('http://127.0.0.1:8765/', 'darwin');
    const win = browserLaunchPlan('http://localhost:8765/', 'win32');
    assert.equal(linux.command, 'xdg-open');
    assert.equal(mac.command, 'open');
    assert.equal(win.command, 'explorer.exe');
    assert.equal(linux.options.shell, false);
    assert.equal(linux.options.detached, true);
    let unrefCalled = false;
    openLoopbackBrowser('http://127.0.0.1:8765/', () => ({ unref: () => { unrefCalled = true; } }), 'linux');
    assert.equal(unrefCalled, true);
  });

  it('honors --open/--no-open and starts a loopback server that can be stopped', async () => {
    assert.equal(shouldOpenBrowser(new Map([['no-open', 'true']]), true, false), false);
    assert.equal(shouldOpenBrowser(new Map([['open', 'true']]), false, true), true);
    assert.equal(shouldOpenBrowser(new Map(), true, true), false);
    assert.throws(
      () => shouldOpenBrowser(new Map([['open', 'true'], ['no-open', 'true']]), true, false),
      (e: unknown) => e instanceof WorkpapersError,
    );
    const dir = mkdtempSync(join(tmpdir(), 'swp-ui-launch-'));
    try {
      initStore(dir, 'CPA');
      const started = await cmdUi(new Map([['port', '0'], ['no-open', 'true'], ['host', '127.0.0.1']]), dir);
      assert.equal(started.bind, '127.0.0.1');
      assert.equal(started.opened, false);
      let opened = '';
      const withOpen = await cmdUi(
        new Map([['port', '0'], ['open', 'true'], ['host', 'localhost']]),
        dir,
        (_cmd, args) => { opened = args[0] ?? ''; return { unref: () => undefined }; },
      );
      assert.equal(withOpen.opened, true);
      assert.equal(opened.startsWith('http://127.0.0.1:'), true);
      const health = await (await fetch(withOpen.url + '/api/health')).json() as { bind: string };
      assert.equal(health.bind, '127.0.0.1');
      await stopActiveUiServer();
      const refused = await startWorkpapersServer({ dataDir: dir, host: '0.0.0.0', port: 0 }).then(
        async (running) => { await running.close(); return false; },
        () => true,
      );
      assert.equal(refused, true);
    } finally {
      await stopActiveUiServer();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps a detached swp ui process alive after stdin EOF', { timeout: 8000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-ui-detach-'));
    initStore(dir, 'CPA');
    const child = spawn(process.execPath, [
      'src/cli/bin.ts', 'ui', '--dir', dir, '--port', '0', '--no-open', '--host', '127.0.0.1',
    ], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const url = await new Promise<string>((resolveUrl, reject) => {
        let buf = '';
        child.stdout?.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const match = /"url":\s*"(http:\/\/127\.0\.0\.1:\d+)"/.exec(buf);
          if (match?.[1] !== undefined) resolveUrl(match[1]);
        });
        child.on('exit', (code) => {
          reject(new Error('ui exited early: ' + String(code)));
        });
      });
      const health = await (await fetch(url + '/api/health')).json() as { status: string };
      assert.equal(health.status, 'ok');
    } finally {
      child.kill('SIGTERM');
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
