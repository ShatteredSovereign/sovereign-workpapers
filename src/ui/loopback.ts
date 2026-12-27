/**
 * Loopback-only bind and URL checks for the local Sovereign Workpapers UI.
 * Non-loopback hosts such as 0.0.0.0 fail closed.
 */
import { fail } from '../core/index.ts';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '::1']);
const OPEN_URL = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})(?:\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=-]*)?$/;
const MAX_PORT = 65_535;

/** Canonical bind address used when the caller asks for localhost. */
export const DEFAULT_LOOPBACK_HOST = '127.0.0.1';

/** Normalize and reject any UI bind host that is not loopback-only. */
export function assertLoopbackHost(raw: string | undefined): string {
  const host = (raw ?? DEFAULT_LOOPBACK_HOST).trim().toLowerCase();
  if (host.length === 0) fail('INVALID_INPUT', 'Invalid --host: expected a loopback address');
  if (!LOOPBACK_HOSTS.has(host)) fail('INVALID_INPUT', 'Refusing non-loopback --host: ' + host);
  return host === 'localhost' ? DEFAULT_LOOPBACK_HOST : host;
}

/** Parse a UI listen port; 0 asks the OS for an ephemeral port. */
export function assertUiPort(raw: string | undefined): number {
  const port = Number(raw ?? '0');
  if (!Number.isSafeInteger(port) || port < 0 || port > MAX_PORT) {
    fail('INVALID_INPUT', 'Invalid --port: expected an integer 0..65535');
  }
  return port;
}

/** Build the loopback URL for a bound host and port. */
export function loopbackUrl(host: string, port: number): string {
  const safeHost = assertLoopbackHost(host);
  const display = safeHost === '::1' ? '[::1]' : safeHost;
  return 'http://' + display + ':' + String(port);
}

function openPortOf(raw: string): number {
  return Number(OPEN_URL.exec(raw)?.[1] ?? '');
}

/** Accept only http loopback URLs on 127.0.0.1, localhost, or [::1]. */
export function assertLoopbackOpenUrl(raw: string): string {
  if (!OPEN_URL.test(raw)) fail('INVALID_INPUT', 'Refusing to open a non-loopback browser URL');
  const port = openPortOf(raw);
  if (!Number.isSafeInteger(port) || port <= 0 || port > MAX_PORT) {
    fail('INVALID_INPUT', 'Refusing to open a loopback URL with an invalid port');
  }
  return raw;
}

/** True when an HTTP Host header names a loopback UI origin. */
export function isLoopbackHostHeader(header: string | undefined): boolean {
  if (header === undefined || header.trim().length === 0) return false;
  const host = header.trim().toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}
