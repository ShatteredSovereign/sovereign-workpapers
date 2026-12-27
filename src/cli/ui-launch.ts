/**
 * swp ui launcher: loopback-only bind, optional browser open, detached keep-alive.
 * Does not attach stdin listeners, so non-TTY EOF cannot shut the server down.
 */
import type { Server } from 'node:http';
import { fail } from '../core/index.ts';
import { startWorkpapersServer } from '../ui/index.ts';
import { openLoopbackBrowser, type BrowserSpawn } from '../ui/browser-open.ts';
import { assertLoopbackHost, assertUiPort } from '../ui/loopback.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { cliLicensePublicKeyEnv } from './flags.ts';

let activeServer: Server | undefined;

function rememberServer(server: Server): void {
  activeServer = server;
}

function closeServer(server: Server | undefined, done: () => void): void {
  if (server === undefined) {
    done();
    return;
  }
  server.close(done);
}

/** Close the UI server started by the most recent cmdUi call. */
export async function stopActiveUiServer(): Promise<void> {
  const server = activeServer;
  activeServer = undefined;
  await new Promise<void>((resolveClose) => { closeServer(server, resolveClose); });
}

function bothOpenFlags(flags: ReadonlyMap<string, string>): boolean {
  return flags.get('open') === 'true' && flags.get('no-open') === 'true';
}

/** Decide whether the launcher should open a browser. */
export function shouldOpenBrowser(
  flags: ReadonlyMap<string, string>,
  stdoutIsTty: boolean,
  ci: boolean,
): boolean {
  if (bothOpenFlags(flags)) fail('INVALID_INPUT', 'Use either --open or --no-open, not both');
  if (flags.get('no-open') === 'true') return false;
  if (flags.get('open') === 'true') return true;
  return stdoutIsTty && !ci;
}

function allowedClients(flags: ReadonlyMap<string, string>): string[] {
  return (flags.get('allowed-clients') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function browserTarget(host: string, port: number, url: string): string {
  return host === '::1' ? 'http://localhost:' + String(port) + '/' : url + '/';
}

/** Start the loopback UI and optionally open a validated browser URL. */
export async function cmdUi(
  flags: ReadonlyMap<string, string>,
  dataDir: string,
  spawnFn?: BrowserSpawn,
): Promise<{ readonly url: string; readonly bind: string; readonly port: number; readonly opened: boolean }> {
  const host = assertLoopbackHost(flags.get('host'));
  const port = assertUiPort(flags.get('port'));
  await stopActiveUiServer();
  const started = await startWorkpapersServer({
    dataDir,
    host,
    port,
    seat: { seatId: flags.get('seat') ?? 'local-owner', role: 'owner', allowedClientIds: allowedClients(flags) },
    licensePublicKey: resolveLicensePublicKey(flags.get('public-key-file'), cliLicensePublicKeyEnv()),
  });
  rememberServer(started.server);
  const opened = shouldOpenBrowser(flags, flags.get('tty') === 'true', flags.get('ci') === 'true');
  if (opened) openLoopbackBrowser(browserTarget(started.host, started.port, started.url), spawnFn);
  return { url: started.url, bind: started.host, port: started.port, opened };
}

function releaseUi(resolveHold: () => void): void {
  void stopActiveUiServer().then(resolveHold);
}

/** Keep the process alive until SIGINT/SIGTERM without reading stdin. */
export function holdUiUntilSignal(): Promise<void> {
  return new Promise((resolveHold) => {
    process.once('SIGINT', () => { releaseUi(resolveHold); });
    process.once('SIGTERM', () => { releaseUi(resolveHold); });
  });
}

/** True when argv starts the local UI server. */
export function isUiCommand(argv: readonly string[]): boolean {
  return argv[0] === 'ui';
}
