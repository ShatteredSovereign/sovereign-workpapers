/**
 * Explicit opt-in manual version check (zero telemetry; never runs unless user invokes check-update).
 */

export const PACKAGE_NAME = 'sovereign-workpapers';
export const CURRENT_VERSION = '0.1.0';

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
