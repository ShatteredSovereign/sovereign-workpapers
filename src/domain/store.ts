/**
 * Atomic JSON workspace store for sovereign-workpapers.
 */
import { existsSync } from 'node:fs';
import {
  assertInsideRoot,
  assertSafeId,
  ensureSafeDir,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../core/index.ts';
import type { AuditEntry } from './audit.ts';
import type { DropRequest, SealedDropEnvelope } from './encrypted-drop.ts';
import type { ClientRecord, FiledIntakeRecord } from './intake-routing.ts';
import type {
  DepletionInput,
  JibLosInput,
  ProductionRunInput,
  ValidatedDoiDeck,
} from './oil-gas.ts';
import type { TrialBalanceAccount } from './tick-and-tie.ts';
import type { WipJobInput } from './wip.ts';

/** Per-well Oil & Gas inputs stored under a client's books. */
export interface ClientOilGasWell {
  readonly wellId: string;
  readonly deck: ValidatedDoiDeck;
  readonly production?: ProductionRunInput;
  readonly jib?: JibLosInput;
  readonly depletion?: DepletionInput;
}

/** Per-client financial books scoped strictly to one clientId (zero workspace fallback). */
export interface ClientBooks {
  readonly trialBalance?: readonly TrialBalanceAccount[];
  readonly tbAsOfDate?: string;
  readonly materialityCents?: number;
  readonly wipAsOfDate?: string;
  readonly wipJobs?: readonly WipJobInput[];
  readonly oilGas?: readonly ClientOilGasWell[];
}

/** Canonical persisted workspace state. */
export interface WorkpapersStore {
  readonly schemaVersion: '1.0.0';
  readonly firmName: string;
  readonly clients: ClientRecord[];
  readonly wipJobs: WipJobInput[];
  readonly doiDecks: ValidatedDoiDeck[];
  readonly trialBalance: TrialBalanceAccount[];
  readonly dropRequests: DropRequest[];
  readonly dropEnvelopes: SealedDropEnvelope[];
  readonly intakeFiles: FiledIntakeRecord[];
  readonly auditLog: AuditEntry[];
  readonly clientBooks?: Readonly<Record<string, ClientBooks>>;
}

const STORE_FILENAME = 'workpapers-store.json';

/** Create a fresh empty WorkpapersStore. */
export function createEmptyStore(firmName = 'Sovereign Workpapers'): WorkpapersStore {
  return {
    schemaVersion: '1.0.0',
    firmName,
    clients: [],
    wipJobs: [],
    doiDecks: [],
    trialBalance: [],
    dropRequests: [],
    dropEnvelopes: [],
    intakeFiles: [],
    auditLog: [],
  };
}

/** Initialize or load the workspace store atomically. */
export function initStore(dataDir: string, firmName = 'Sovereign Workpapers'): WorkpapersStore {
  const safeDir = ensureSafeDir(dataDir);
  const storePath = assertInsideRoot(safeDir, STORE_FILENAME);
  if (existsSync(storePath)) return loadStore(safeDir);
  const fresh = createEmptyStore(firmName);
  writeJsonAtomic(storePath, fresh);
  return fresh;
}

/** Load an existing WorkpapersStore from disk (fail-closed on malformed JSON or symlinks). */
export function loadStore(dataDir: string): WorkpapersStore {
  const safeDir = ensureSafeDir(dataDir);
  const storePath = assertInsideRoot(safeDir, STORE_FILENAME);
  if (!existsSync(storePath)) {
    fail('NOT_FOUND', `Workpapers store not initialized at ${storePath}. Run "swp init" first.`);
  }
  const parsed = parseJsonSafe(readBoundedUtf8(storePath));
  if (parsed === null || typeof parsed !== 'object' || (parsed as Record<string, unknown>)['schemaVersion'] !== '1.0.0') {
    fail('INVALID_INPUT', 'Unsupported or corrupted workpapers store schema');
  }
  return parsed as WorkpapersStore;
}

/** Persist WorkpapersStore atomically via temp-file + fsync + rename (FM-006). */
export function saveStore(dataDir: string, store: WorkpapersStore): void {
  const safeDir = ensureSafeDir(dataDir);
  const storePath = assertInsideRoot(safeDir, STORE_FILENAME);
  writeJsonAtomic(storePath, store);
}

/** Look up per-client books strictly by validated clientId via Map (FM-026, zero workspace fallback). */
export function getClientBooks(store: WorkpapersStore, clientId: string): ClientBooks | undefined {
  const safeClient = assertSafeId(clientId, 'clientId');
  if (store.clientBooks === undefined) return undefined;
  const map = new Map<string, ClientBooks>(Object.entries(store.clientBooks));
  return map.get(safeClient);
}

/** Return a new WorkpapersStore with updated ClientBooks for clientId, preserving unknown keys. */
export function setClientBooks(
  store: WorkpapersStore,
  clientId: string,
  books: ClientBooks,
): WorkpapersStore {
  const safeClient = assertSafeId(clientId, 'clientId');
  const nextBooks: Record<string, ClientBooks> = { ...(store.clientBooks ?? {}), [safeClient]: books };
  return { ...store, clientBooks: nextBooks };
}
