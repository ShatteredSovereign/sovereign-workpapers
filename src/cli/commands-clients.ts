/**
 * CLI handlers for Workpapers-native client registration and catalog listing.
 */
import { hydrateWorkspaceClients, loadStore, maskClientRecord, registerWorkspaceClient } from '../domain/index.ts';
import { parseSeatFromFlags, requireSheetFlag } from './seat-flags.ts';

/** Register a client in the local Workpapers workspace. */
export function cmdClientAdd(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const seat = parseSeatFromFlags(flags);
  const displayName = requireSheetFlag(flags, 'name');
  const clientId = flags.get('client');
  const client = registerWorkspaceClient(dataDir, seat, {
    displayName,
    ...(clientId !== undefined && clientId !== '' ? { clientId } : {}),
  });
  return { clientId: client.clientId, displayName: client.displayName };
}

/** List every workspace client ID and name, including Accounting-discovered clients. */
export function cmdClientList(_flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const clients = hydrateWorkspaceClients(dataDir, loadStore(dataDir)).clients
    .map((row) => maskClientRecord(row))
    .map((row) => ({ clientId: row.clientId, displayName: row.displayName }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.clientId.localeCompare(b.clientId));
  return { clients };
}
