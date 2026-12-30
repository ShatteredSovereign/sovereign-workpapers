/**
 * CLI handler for registering a Workpapers-native client.
 */
import { registerWorkspaceClient } from '../domain/index.ts';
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
