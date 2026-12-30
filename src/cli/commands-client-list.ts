/**
 * Machine-readable workspace client catalog for the desktop assign-clients UI.
 */
import { hydrateWorkspaceClients, loadStore, maskClientRecord } from '../domain/index.ts';

/** List every workspace client ID and name, including Accounting-discovered clients. */
export function cmdClientList(_flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const clients = hydrateWorkspaceClients(dataDir, loadStore(dataDir)).clients
    .map((row) => maskClientRecord(row))
    .map((row) => ({ clientId: row.clientId, displayName: row.displayName }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.clientId.localeCompare(b.clientId));
  return { clients };
}
