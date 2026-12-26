/**
 * Offline changelog update helper used by the library and CLI.
 * Never opens a socket.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeChangelogDelta, parseChangelog, type ChangelogDelta } from './changelog.ts';

/** Offline changelog / What's New delta returned by the default check-update path. */
export interface OfflineUpdateCheckResult {
  readonly packageName: string;
  readonly currentVersion: string;
  readonly targetVersion: string;
  readonly updateAvailable: boolean;
  readonly delta: ChangelogDelta;
  readonly note: string;
  readonly network: false;
}

const PACKAGE_NAME = 'sovereign-workpapers';
const CURRENT_VERSION = '0.1.0';

function defaultChangelogPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'CHANGELOG.md');
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((part) => Number(part));
  const pb = b.split('.').map((part) => Number(part));
  for (let i = 0; i < 3; i++) {
    const delta = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function latestChangelogVersion(changelogText: string, fallback: string): string {
  const versions = parseChangelog(changelogText)
    .map((block) => block.version)
    .filter((version) => version !== 'Unreleased');
  return versions.sort(compareSemver).at(-1) ?? fallback;
}

function readChangelogText(input?: {
  readonly changelogText?: string;
  readonly changelogPath?: string;
}): string {
  if (input?.changelogText !== undefined) return input.changelogText;
  return readFileSync(input?.changelogPath ?? defaultChangelogPath(), 'utf8');
}

/** Compute an offline multi-version changelog delta. Never opens a socket. */
export function checkForUpdateOffline(input?: {
  readonly currentVersion?: string;
  readonly targetVersion?: string;
  readonly changelogText?: string;
  readonly changelogPath?: string;
}): OfflineUpdateCheckResult {
  const currentVersion = input?.currentVersion ?? CURRENT_VERSION;
  const changelogText = readChangelogText(input);
  const targetVersion = input?.targetVersion ?? latestChangelogVersion(changelogText, currentVersion);
  const delta = computeChangelogDelta({ currentVersion, targetVersion, changelogText });
  const updateAvailable = delta.versions.length > 0;
  return {
    packageName: PACKAGE_NAME,
    currentVersion,
    targetVersion,
    updateAvailable,
    delta,
    note: updateAvailable ? 'Offline changelog delta computed.' : 'No newer changelog versions.',
    network: false,
  };
}
