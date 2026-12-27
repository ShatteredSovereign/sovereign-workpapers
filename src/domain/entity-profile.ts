/**
 * Import a shared sovereign.entity-profile.v1 file into client/engagement metadata.
 * Summaries always mask the EIN.
 */
import { assertSafeId, fail } from '../core/index.ts';
import { maskEinTin, maskSharedEntityProfile, maskedProfileMessage } from './entity-profile-mask.ts';
import { readEntityProfileFile } from './entity-profile-read.ts';
import { validateEntityProfile, type EntityProfile } from './entity-profile-validate.ts';
import { writeEntityProfileFile } from './entity-profile-write.ts';
import type { ClientRecord } from './intake-routing.ts';
import { loadStore, saveStore, type WorkpapersStore } from './store.ts';
import type { EngagementClientMetadata } from './engagement.ts';

export { ENTITY_PROFILE_MAX_BYTES, readEntityProfileFile } from './entity-profile-read.ts';
export { maskEinTin, maskProfileText, maskedProfileMessage, maskSharedEntityProfile, maskStateAccount } from './entity-profile-mask.ts';
export { ENTITY_PROFILE_SCHEMA, validateEntityProfile, type EntityProfile } from './entity-profile-validate.ts';
export { ENTITY_PROFILE_FILENAME } from './entity-profile-types.ts';
export { serializeEntityProfile, writeEntityProfileFile } from './entity-profile-write.ts';
export type { EntityProfileAddress, StateRegistration } from './entity-profile-types.ts';

/** Masked import summary safe for stdout, UI status, and logs. */
export interface EntityProfileImportSummary {
  readonly ok: true;
  readonly schemaVersion: EntityProfile['schemaVersion'];
  readonly clientId: string;
  readonly legalName: string;
  readonly displayName: string;
  readonly maskedEin: string | null;
  readonly dbaName?: string;
  readonly entityType?: string;
  readonly fiscalYearEnd?: string;
  readonly accountingMethod?: EntityProfile['accountingMethod'];
  readonly email?: string;
  readonly phone?: string;
}

/** Public client metadata with EIN masked. */
export interface MaskedEntityProfile extends Omit<EntityProfile, 'ein' | 'tin' | 'disk' | 'stateRegistrations'> {
  readonly maskedEin: string | null;
  readonly stateRegistrations: EntityProfile['stateRegistrations'];
}

function displayNameOf(profile: EntityProfile): string {
  return profile.dbaName ?? profile.legalName;
}

function maskedEinOf(profile: EntityProfile): string | null {
  const raw = profile.ein ?? profile.tin;
  return raw === undefined ? null : maskEinTin(raw);
}

function optionalSummary(profile: EntityProfile): Partial<EntityProfileImportSummary> {
  return {
    ...(profile.dbaName !== undefined ? { dbaName: profile.dbaName } : {}),
    ...(profile.entityType !== undefined ? { entityType: profile.entityType } : {}),
    fiscalYearEnd: profile.fiscalYearEnd,
    accountingMethod: profile.accountingMethod,
    ...(profile.email !== undefined ? { email: profile.email } : {}),
    ...(profile.phone !== undefined ? { phone: profile.phone } : {}),
  };
}

/** Build a masked summary for CLI stdout and UI status text. */
export function summarizeEntityProfile(clientId: string, profile: EntityProfile): EntityProfileImportSummary {
  return {
    ok: true,
    schemaVersion: profile.schemaVersion,
    clientId,
    legalName: profile.legalName,
    displayName: displayNameOf(profile),
    maskedEin: maskedEinOf(profile),
    ...optionalSummary(profile),
  };
}

/** Return a copy of the profile with identifiers masked. */
export function maskEntityProfile(profile: EntityProfile): MaskedEntityProfile {
  const masked = maskSharedEntityProfile(profile);
  return {
    schemaVersion: profile.schemaVersion,
    legalName: profile.legalName,
    address: profile.address,
    addressText: profile.addressText,
    fiscalYearEnd: profile.fiscalYearEnd,
    accountingMethod: profile.accountingMethod,
    maskedEin: maskedEinOf(profile),
    stateRegistrations: masked.stateRegistrations,
    ...optionalSummary(profile),
  };
}

/** Public client row with EIN masked for UI and API responses. */
export interface PublicClientRecord {
  readonly clientId: string;
  readonly displayName: string;
  readonly entityProfile?: MaskedEntityProfile;
}

/** Mask EIN fields on a client record before UI/API emission. */
export function maskClientRecord(client: ClientRecord): PublicClientRecord {
  if (client.entityProfile === undefined) {
    return { clientId: client.clientId, displayName: client.displayName };
  }
  return {
    clientId: client.clientId,
    displayName: client.displayName,
    entityProfile: maskEntityProfile(client.entityProfile),
  };
}

function upsertClient(store: WorkpapersStore, clientId: string, profile: EntityProfile): ClientRecord {
  const record: ClientRecord = {
    clientId,
    displayName: displayNameOf(profile),
    entityProfile: profile,
  };
  const idx = store.clients.findIndex((row) => row.clientId === clientId);
  if (idx >= 0) store.clients[idx] = record;
  else store.clients.push(record);
  return record;
}

/** Apply validated profile metadata onto a client record in the store. */
export function applyEntityProfile(store: WorkpapersStore, clientId: string, profile: EntityProfile): ClientRecord {
  return upsertClient(store, assertSafeId(clientId, 'clientId'), profile);
}

function optionalMetaFromProfile(profile: EntityProfile): Partial<EngagementClientMetadata> {
  const ein = profile.ein ?? profile.tin;
  return {
    ...optionalSummary(profile),
    legalName: profile.legalName,
    address: profile.address,
    ...(ein !== undefined ? { ein } : {}),
  };
}

/** Copy profile fields onto engagement client metadata (EIN stays on the local profile). */
export function engagementMetadataFromProfile(
  displayName: string,
  profile: EntityProfile | undefined,
): EngagementClientMetadata {
  if (profile === undefined) return { displayName };
  return { displayName, ...optionalMetaFromProfile(profile) };
}

/** Mask EIN fields on engagement metadata before CLI/UI emission. */
export function maskEngagementMetadata(meta: EngagementClientMetadata): EngagementClientMetadata {
  if (meta.ein === undefined) return meta;
  const { ein, ...rest } = meta;
  return { ...rest, ein: maskEinTin(ein) };
}

/** Load a profile for CLI auto-fill without mutating the store. */
export function loadEntityProfile(filePath: string): EntityProfile {
  return validateEntityProfile(readEntityProfileFile(filePath));
}

/** Read-modify-write a shared entity-profile.json file. */
export function saveEntityProfile(filePath: string, raw: unknown): EntityProfile {
  return writeEntityProfileFile(filePath, validateEntityProfile(raw));
}

/** Read, validate, and apply an entity-profile.json file to a client. */
export function importEntityProfileFile(
  dataDir: string,
  clientId: string,
  filePath: string,
): EntityProfileImportSummary {
  const profile = loadEntityProfile(filePath);
  const store = loadStore(dataDir);
  applyEntityProfile(store, clientId, profile);
  saveStore(dataDir, store);
  return summarizeEntityProfile(assertSafeId(clientId, 'clientId'), profile);
}

/** Parse and apply an already-loaded entity-profile JSON value. */
export function importEntityProfileValue(
  dataDir: string,
  clientId: string,
  raw: unknown,
): EntityProfileImportSummary {
  try {
    const profile = validateEntityProfile(raw);
    const store = loadStore(dataDir);
    applyEntityProfile(store, clientId, profile);
    saveStore(dataDir, store);
    return summarizeEntityProfile(assertSafeId(clientId, 'clientId'), profile);
  } catch (err: unknown) {
    const message = err instanceof Error ? maskedProfileMessage(err.message) : 'Invalid entity-profile';
    fail('INVALID_INPUT', message);
  }
}
