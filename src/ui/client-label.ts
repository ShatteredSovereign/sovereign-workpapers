/**
 * CPA-facing client labels. Internal IDs stay in option values and URLs only.
 */
import { mergeWorkspaceClients, type WorkpapersStore } from '../domain/index.ts';

/** Visible picker text: the client name, never the internal ID. */
export function clientPickerLabel(displayName: string): string {
  return displayName;
}

/** Resolve a client name for sheet headers, falling back to the ID only if unnamed. */
export function resolveClientDisplayName(
  store: WorkpapersStore,
  dataDir: string,
  clientId: string,
): string {
  const match = mergeWorkspaceClients(store, dataDir).find((row) => row.clientId === clientId);
  const name = match?.displayName.trim() ?? '';
  return name.length > 0 ? name : clientId;
}
