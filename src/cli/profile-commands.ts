/**
 * CLI handlers for swp profile import and --entity-profile auto-fill.
 * Stdout summaries always carry a masked EIN.
 */
import { fail } from '../core/index.ts';
import {
  applyEntityProfile,
  engagementMetadataFromProfile,
  ENTITY_PROFILE_FILENAME,
  importEntityProfileFile,
  loadEntityProfile,
  loadStore,
  maskEngagementMetadata,
  saveStore,
  type Engagement,
  type EngagementClientMetadata,
  type EntityProfile,
} from '../domain/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
} from '../module-contract/index.ts';
import { parseSeatFromFlags, requireSheetFlag } from './seat-flags.ts';

/** Load --entity-profile when present; otherwise return undefined. */
export function optionalEntityProfile(flags: ReadonlyMap<string, string>): EntityProfile | undefined {
  const path = flags.get('entity-profile');
  return path === undefined ? undefined : loadEntityProfile(path);
}

function requireProfilePath(flags: ReadonlyMap<string, string>): string {
  const path = flags.get('file') ?? flags.get('entity-profile');
  if (path === undefined || path.trim().length === 0) {
    fail('INVALID_INPUT', 'Missing entity-profile path: profile import <' + ENTITY_PROFILE_FILENAME + '>');
  }
  return path;
}

function gateClientWrite(flags: ReadonlyMap<string, string>): string {
  const seat = parseSeatFromFlags(flags);
  const clientId = requireSheetFlag(flags, 'client');
  assertWorkpapersActionAllowed(seat.role, 'edit_schedules');
  assertClientAclAllowed(seat, clientId);
  return clientId;
}

/** Import entity-profile.json into a client record. */
export function cmdProfileImport(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  return importEntityProfileFile(dataDir, gateClientWrite(flags), requireProfilePath(flags));
}

/** Resolve engagement display name from --name or a loaded entity profile. */
export function engagementDisplayName(
  flags: ReadonlyMap<string, string>,
  profile: EntityProfile | undefined,
): string {
  const named = flags.get('name');
  if (named !== undefined && named.trim().length > 0) return named.trim();
  if (profile !== undefined) return profile.dbaName ?? profile.legalName;
  return requireSheetFlag(flags, 'client');
}

/** Build engagement client metadata, filling gaps from --entity-profile. */
export function engagementMetadataFromFlags(
  flags: ReadonlyMap<string, string>,
  profile: EntityProfile | undefined,
): EngagementClientMetadata {
  return engagementMetadataFromProfile(engagementDisplayName(flags, profile), profile);
}

/** Persist --entity-profile onto the client record when the flag is present. */
export function applyEntityProfileFlag(
  flags: ReadonlyMap<string, string>,
  dataDir: string,
  clientId: string,
): EntityProfile | undefined {
  const profile = optionalEntityProfile(flags);
  if (profile === undefined) return undefined;
  const store = loadStore(dataDir);
  applyEntityProfile(store, clientId, profile);
  saveStore(dataDir, store);
  return profile;
}

/** Mask EIN fields on a created engagement before CLI emission. */
export function maskEngagementForCli(engagement: Engagement): Engagement {
  return { ...engagement, clientMetadata: maskEngagementMetadata(engagement.clientMetadata) };
}
