/**
 * Explicit opt-in update check. Default path is offline changelog delta
 * (zero telemetry, zero background phone-home). Network registry lookup
 * runs only when the caller invokes checkForUpdate or passes --online.
 */
import { checkForUpdateOffline } from '../support/offline-update.ts';

export const PACKAGE_NAME = 'sovereign-workpapers';
export const CURRENT_VERSION = '0.2.0';
export { checkForUpdateOffline, type OfflineUpdateCheckResult } from '../support/offline-update.ts';

/** Structured outcome of an explicit user-invoked npm registry version check. */
export interface UpdateCheckResult {
  readonly packageName: string;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly note: string;
}

/** Check npm registry for the latest published version only when explicitly invoked. */
export async function checkForUpdate(
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateCheckResult> {
  try {
    const res = await fetchImpl(`https://registry.npmjs.org/${PACKAGE_NAME}/latest`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        packageName: PACKAGE_NAME,
        currentVersion: CURRENT_VERSION,
        latestVersion: null,
        updateAvailable: false,
        note: `Registry returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { version?: unknown };
    const latest = typeof data.version === 'string' ? data.version : null;
    const updateAvailable = latest !== null && latest !== CURRENT_VERSION;
    return {
      packageName: PACKAGE_NAME,
      currentVersion: CURRENT_VERSION,
      latestVersion: latest,
      updateAvailable,
      note: updateAvailable
        ? `Update available: ${latest}. Run "npm install -g ${PACKAGE_NAME}@latest"`
        : 'Up to date.',
    };
  } catch {
    // intentional-fallback: explicit manual version check degrades cleanly when offline
    return {
      packageName: PACKAGE_NAME,
      currentVersion: CURRENT_VERSION,
      latestVersion: null,
      updateAvailable: false,
      note: 'Offline or registry unreachable.',
    };
  }
}

/** Run check-update: offline changelog delta unless --online is set. */
export async function cmdCheckUpdate(flags: ReadonlyMap<string, string>): Promise<unknown> {
  if (flags.get('online') === 'true') return checkForUpdate();
  const currentVersion = flags.get('from');
  const targetVersion = flags.get('to');
  const changelogPath = flags.get('changelog');
  return checkForUpdateOffline({
    ...(currentVersion !== undefined ? { currentVersion } : {}),
    ...(targetVersion !== undefined ? { targetVersion } : {}),
    ...(changelogPath !== undefined ? { changelogPath } : {}),
  });
}
