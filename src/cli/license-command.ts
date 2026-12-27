/**
 * `swp license status|activate|deactivate`: offline Ed25519, zero phone-home.
 * Status output reports the key fingerprint only and never prints email or the raw key.
 */
import { existsSync } from 'node:fs';
import { fail } from '../core/index.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { cliLicensePublicKeyEnv } from './flags.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  type ActiveLicenseStatus,
} from '../support/license-store.ts';
import { readLicenseKeyFile } from '../support/support-info.ts';

const LICENSE_ACTIONS: ReadonlySet<string> = new Set(['status', 'activate', 'deactivate']);

/** Optional stdin reader for `license activate --stdin`. */
export interface LicenseCliIo {
  readonly readStdin?: () => Promise<string>;
}

function publicKeyOf(flags: ReadonlyMap<string, string>): string {
  const key = resolveLicensePublicKey(flags.get('public-key-file'), cliLicensePublicKeyEnv());
  if (key === null) fail('INVALID_INPUT', 'Ed25519 license public key is required.');
  return key;
}

function looksLikeKeyPath(value: string): boolean {
  return !value.startsWith('SOV1.') && existsSync(value);
}

function keyFromFileFlag(flags: ReadonlyMap<string, string>): string | undefined {
  const path = flags.get('file') ?? flags.get('license-file');
  if (path === undefined) return undefined;
  const text = readLicenseKeyFile(path);
  if (text === undefined) fail('INVALID_INPUT', 'License key file is missing or unreadable.');
  return text;
}

function keyFromNamedValue(raw: string | undefined): string | undefined {
  const value = raw?.trim() ?? '';
  if (value === '') return undefined;
  if (!looksLikeKeyPath(value)) return value;
  const fromPath = readLicenseKeyFile(value);
  if (fromPath === undefined) fail('INVALID_INPUT', 'License key file is missing or unreadable.');
  return fromPath;
}

async function readStdinKey(io: LicenseCliIo): Promise<string | undefined> {
  if (io.readStdin !== undefined) {
    const text = (await io.readStdin()).trim();
    return text === '' ? undefined : text;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text === '' ? undefined : text;
}

async function licenseKeyFromFlags(flags: ReadonlyMap<string, string>, io: LicenseCliIo): Promise<string> {
  const key = keyFromNamedValue(flags.get('key')) ?? keyFromFileFlag(flags)
    ?? (flags.get('stdin') === 'true' ? await readStdinKey(io) : undefined);
  if (key !== undefined) return key;
  fail('INVALID_INPUT', 'Usage: swp license activate <key-or-file> [--key <key>] [--file <path>] [--license-file <path>] [--stdin]');
}

function licenseAction(flags: ReadonlyMap<string, string>): string {
  const action = flags.get('license-action') ?? 'status';
  if (!LICENSE_ACTIONS.has(action)) {
    fail('INVALID_INPUT', 'Usage: swp license status | swp license activate <key-or-file> | swp license deactivate');
  }
  return action;
}

/** Copy `license status|activate|deactivate` positionals onto flags. */
export function applyLicensePositionals(positionals: readonly string[], flags: Map<string, string>): void {
  const action = positionals[0] ?? 'status';
  flags.set('license-action', action);
  const token = positionals[1];
  if (token !== undefined && flags.get('key') === undefined && flags.get('file') === undefined) {
    flags.set('key', token);
  }
}

/** Dispatches `swp license status`, `activate`, and `deactivate`. */
export async function cmdLicense(
  flags: ReadonlyMap<string, string>,
  dataDir: string,
  io: LicenseCliIo = {},
): Promise<ActiveLicenseStatus> {
  const action = licenseAction(flags);
  if (action === 'status') return getActiveLicenseStatus(dataDir, publicKeyOf(flags), flags.get('as-of'));
  if (action === 'deactivate') return deactivateLicenseKey(dataDir);
  return activateLicenseKey(dataDir, await licenseKeyFromFlags(flags, io), publicKeyOf(flags));
}

export const LICENSE_HELP =
  '  license status [--dir <path>] [--public-key-file <path>] [--as-of YYYY-MM-DD]\n' +
  '  license activate <key-or-file> [--dir <path>] [--key <SOV1>] [--file <path>] [--license-file <path>] [--stdin] [--public-key-file <path>]\n' +
  '  license deactivate [--dir <path>]';
