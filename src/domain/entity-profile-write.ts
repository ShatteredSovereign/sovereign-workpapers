/**
 * Additive read-modify-write serialization for entity-profile.json.
 * Unknown keys stay untouched. entityType spelling is preserved unless edited.
 */
import { existsSync } from 'node:fs';
import { writeJsonAtomic } from '../core/index.ts';
import { cloneProfileRecord } from './entity-profile-safety.ts';
import { readEntityProfileFile } from './entity-profile-read.ts';
import { ENTITY_PROFILE_SCHEMA, type EntityProfile, type EntityProfileDisk } from './entity-profile-types.ts';
import { validateEntityProfile } from './entity-profile-validate.ts';
import {
  writeAccounting,
  writeAddress,
  writeAliased,
  writeFiscalYearEnd,
} from './entity-profile-write-address.ts';
import {
  writeEin,
  writeEntityType,
  writeOptionalIds,
  writeProfileState,
} from './entity-profile-write-fields.ts';

/** Builds the on-disk document, preserving unknown keys and original spellings. */
export function serializeEntityProfile(profile: EntityProfile, existing: unknown): EntityProfileDisk {
  const disk = cloneProfileRecord(existing ?? profile.disk);
  disk['schemaVersion'] = ENTITY_PROFILE_SCHEMA;
  if (disk['schema'] !== undefined) disk['schema'] = ENTITY_PROFILE_SCHEMA;
  disk['legalName'] = profile.legalName;
  writeOptionalIds(disk, profile);
  writeEin(disk, profile.ein, 'ein');
  writeEin(disk, profile.tin, 'tin');
  writeEntityType(disk, profile);
  writeAddress(disk, profile);
  writeAliased(disk, 'dbaName', 'dba', profile.dbaName ?? '');
  writeProfileState(disk, profile);
  writeFiscalYearEnd(disk, profile);
  writeAccounting(disk, profile);
  if (profile.taxYear !== undefined) disk['taxYear'] = profile.taxYear;
  return disk;
}

/** Atomically writes a validated entity profile, preserving unknown on-disk keys. */
export function writeEntityProfileFile(filePath: string, profile: EntityProfile): EntityProfile {
  const existing = existsSync(filePath) ? readEntityProfileFile(filePath) : profile.disk;
  const payload = serializeEntityProfile(profile, existing);
  writeJsonAtomic(filePath, payload);
  return validateEntityProfile(payload);
}
