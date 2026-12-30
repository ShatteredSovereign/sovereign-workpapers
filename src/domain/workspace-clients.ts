/**
 * Workspace client catalog: registered clients plus Trial Balance books and
 * on-disk client directories created by local imports.
 */
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { assertSafeId } from '../core/index.ts';
import type { ClientRecord } from './intake-routing.ts';
import type { WorkpapersStore } from './store.ts';

const SAFE_CLIENT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;

function isSafeClientId(clientId: string): boolean {
  return SAFE_CLIENT_ID_RE.test(clientId) && !clientId.includes('..');
}

function addMissingClient(byId: Map<string, ClientRecord>, clientId: string): void {
  if (!isSafeClientId(clientId) || byId.has(clientId)) return;
  byId.set(clientId, { clientId, displayName: clientId });
}

function listClientDirectoryIds(dataDir: string): readonly string[] {
  const root = join(dataDir, 'clients');
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

/**
 * Sovereign Suite desktop keeps each module's data in <Data Folder>/modules/<module-id>.
 * Sovereign Accounting stores each client as <Data Folder>/modules/sovereign-accounting/<client-slug>/<year>/books.sqlite.
 * A client created in Accounting must be selectable in Workpapers, otherwise a fresh Suite install shows
 * "No authorized clients assigned to this seat" and no workpaper sheet can be created from the UI.
 */
function listSuiteAccountingClientIds(dataDir: string): readonly string[] {
  const modulesDir = dirname(dataDir);
  if (basename(modulesDir) !== 'modules' || basename(dataDir) !== 'sovereign-workpapers') return [];
  const root = join(modulesDir, 'sovereign-accounting');
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isSafeClientId(entry.name))
    .filter((entry) => {
      const clientDir = join(root, entry.name);
      try {
        return readdirSync(clientDir, { withFileTypes: true }).some(
          (year) => year.isDirectory() && existsSync(join(clientDir, year.name, 'books.sqlite')),
        );
      } catch {
        return false;
      }
    })
    .map((entry) => entry.name);
}

function displayNameFromSlug(slug: string): string {
  return slug
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/** Merge registered clients with clientBooks keys and `clients/` directories. */
export function mergeWorkspaceClients(store: WorkpapersStore, dataDir: string): ClientRecord[] {
  const byId = new Map<string, ClientRecord>();
  for (const row of store.clients) byId.set(row.clientId, row);
  for (const clientId of Object.keys(store.clientBooks ?? {})) addMissingClient(byId, clientId);
  for (const clientId of listClientDirectoryIds(dataDir)) addMissingClient(byId, clientId);
  for (const clientId of listSuiteAccountingClientIds(dataDir)) {
    if (!isSafeClientId(clientId) || byId.has(clientId)) continue;
    byId.set(clientId, { clientId, displayName: displayNameFromSlug(clientId) });
  }
  return [...byId.values()];
}

/** Return a store view whose `clients` list includes every workspace client. */
export function hydrateWorkspaceClients(dataDir: string, store: WorkpapersStore): WorkpapersStore {
  return { ...store, clients: mergeWorkspaceClients(store, dataDir) };
}

/** Persist a client record when a local import creates books for a new clientId. */
export function ensureClientRecord(store: WorkpapersStore, clientId: string, displayName?: string): void {
  const safeClient = assertSafeId(clientId, 'clientId');
  if (store.clients.some((row) => row.clientId === safeClient)) return;
  store.clients.push({ clientId: safeClient, displayName: displayName ?? safeClient });
}
