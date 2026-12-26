/**
 * Dismissible first-launch What's New state stored outside vault/secret paths.
 */
import { existsSync } from 'node:fs';
import { basename, normalize, resolve } from 'node:path';
import { fail, parseJsonSafe, readBoundedUtf8, writeJsonAtomic } from '../core/index.ts';

/** Persisted What's New dismissal state. */
export interface WhatsNewState {
  readonly lastSeenVersion: string;
  readonly dismissedVersion: string;
}

const FORBIDDEN_PATH_MARKERS: readonly string[] = [
  '.sovereign/vault',
  '.sovereign\\vault',
  '/.vault',
  '\\.vault',
  '.vault/',
  '.vault\\',
  '/.env',
  '\\.env',
];

function normalizedPath(filePath: string): string {
  return normalize(resolve(filePath)).replace(/\\/g, '/').toLowerCase();
}

/** Fail closed when a What's New state path points at a vault or secret file. */
export function assertWhatsNewStatePath(filePath: string): string {
  const resolved = resolve(filePath);
  const lowered = normalizedPath(filePath);
  const base = basename(resolved).toLowerCase();
  if (base === '.env' || base === '.vault' || base.startsWith('.env.')) {
    fail('PATH_TRAVERSAL', 'What\'s New state refuses vault or secret paths');
  }
  if (FORBIDDEN_PATH_MARKERS.some((marker) => lowered.includes(marker.replace(/\\/g, '/')))) {
    fail('PATH_TRAVERSAL', 'What\'s New state refuses vault or secret paths');
  }
  if (lowered.endsWith('/.vault') || lowered.includes('/vault/')) {
    fail('PATH_TRAVERSAL', 'What\'s New state refuses vault or secret paths');
  }
  return resolved;
}

function emptyState(): WhatsNewState {
  return { lastSeenVersion: '', dismissedVersion: '' };
}

/** Load What's New state from a non-vault path; missing files yield an empty state. */
export function loadWhatsNewState(filePath: string): WhatsNewState {
  const safePath = assertWhatsNewStatePath(filePath);
  if (!existsSync(safePath)) return emptyState();
  const parsed = parseJsonSafe(readBoundedUtf8(safePath));
  if (parsed === null || typeof parsed !== 'object') return emptyState();
  const rec = parsed as Record<string, unknown>;
  return {
    lastSeenVersion: typeof rec['lastSeenVersion'] === 'string' ? rec['lastSeenVersion'] : '',
    dismissedVersion: typeof rec['dismissedVersion'] === 'string' ? rec['dismissedVersion'] : '',
  };
}

/** True when the current version has not been dismissed yet. */
export function shouldShowWhatsNew(filePath: string, currentVersion: string): boolean {
  return loadWhatsNewState(filePath).dismissedVersion !== currentVersion;
}

/** Persist last-seen / dismissed version to a non-vault state file. */
export function dismissWhatsNew(filePath: string, currentVersion: string): WhatsNewState {
  const safePath = assertWhatsNewStatePath(filePath);
  const next: WhatsNewState = { lastSeenVersion: currentVersion, dismissedVersion: currentVersion };
  writeJsonAtomic(safePath, next);
  return next;
}
