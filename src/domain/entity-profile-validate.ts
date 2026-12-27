/**
 * Fail-closed validator for sovereign.entity-profile.v1 documents.
 * Unknown schema versions, missing identity fields, and pollution keys are rejected.
 */
import { fail, WorkpapersError } from '../core/index.ts';
import { addressObjectOf, addressStateOf, addressTextOf, parseProfileAddress } from './entity-profile-address.ts';
import { parseAccountingMethod, parseFiscalYearEnd, parseProfileState } from './entity-profile-calendar.ts';
import { parseProfileEin } from './entity-profile-ein.ts';
import { optionalInt, optionalString, pickAliasedString, readSchemaVersion } from './entity-profile-fields.ts';
import { parseEntityType } from './entity-profile-kind.ts';
import { maskedProfileMessage } from './entity-profile-mask.ts';
import { parseStateRegistrations } from './entity-profile-registrations.ts';
import { asProfileRecord, cloneProfileRecord, walkForbiddenKeys } from './entity-profile-safety.ts';
import { ENTITY_PROFILE_SCHEMA, type EntityProfile } from './entity-profile-types.ts';

export { ENTITY_PROFILE_SCHEMA } from './entity-profile-types.ts';
export type { EntityProfile, EntityProfileAddress } from './entity-profile-types.ts';

const MAX_NAME = 200;
const MAX_ID = 80;
const MAX_SHORT = 80;
const MAX_PHONE = 32;
const MAX_EMAIL = 120;
const TAX_YEAR_MIN = 1900;
const TAX_YEAR_MAX = 2100;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function nonempty(value: string | undefined): string | undefined {
  return value === undefined || value.length === 0 ? undefined : value;
}

function optionalId(rec: Record<string, unknown>, key: string): string | undefined {
  return nonempty(optionalString(rec, key, MAX_ID));
}

function optionalEin(rec: Record<string, unknown>, key: string): string | undefined {
  const raw = nonempty(optionalString(rec, key, 10));
  return raw === undefined ? undefined : parseProfileEin(raw, key);
}

function readLegalName(rec: Record<string, unknown>): string {
  const name = pickAliasedString(rec, 'legalName', 'entityName', MAX_NAME);
  if (name === undefined || name.length === 0) {
    fail('INVALID_INPUT', 'entity-profile.json legalName is required.');
  }
  return name;
}

function optionalEmail(rec: Record<string, unknown>): string | undefined {
  const email = nonempty(optionalString(rec, 'email', MAX_EMAIL));
  if (email === undefined) return undefined;
  if (!EMAIL_PATTERN.test(email)) fail('INVALID_INPUT', 'email must be a valid address');
  return email;
}

function identityFields(rec: Record<string, unknown>): Partial<EntityProfile> {
  const dbaName = nonempty(pickAliasedString(rec, 'dbaName', 'dba', MAX_NAME));
  const companyId = optionalId(rec, 'companyId');
  const clientId = optionalId(rec, 'clientId');
  const ein = optionalEin(rec, 'ein');
  const tin = optionalEin(rec, 'tin');
  return {
    ...(dbaName !== undefined ? { dbaName } : {}),
    ...(companyId !== undefined ? { companyId } : {}),
    ...(clientId !== undefined ? { clientId } : {}),
    ...(ein !== undefined ? { ein } : {}),
    ...(tin !== undefined ? { tin } : {}),
  };
}

function kindFields(rec: Record<string, unknown>): Partial<EntityProfile> {
  const entityTypeRaw = optionalString(rec, 'entityType', MAX_SHORT) ?? '';
  const entityType = parseEntityType(entityTypeRaw);
  const taxYear = optionalInt(rec, 'taxYear', TAX_YEAR_MIN, TAX_YEAR_MAX);
  const phone = nonempty(optionalString(rec, 'phone', MAX_PHONE));
  const email = optionalEmail(rec);
  return {
    ...(entityType.length > 0 ? { entityType, entityTypeRaw } : {}),
    ...(taxYear !== undefined ? { taxYear } : {}),
    ...(phone !== undefined ? { phone } : {}),
    ...(email !== undefined ? { email } : {}),
  };
}

function buildProfile(rec: Record<string, unknown>): EntityProfile {
  const parsedAddress = parseProfileAddress(rec['address']);
  const state = parseProfileState(rec, addressStateOf(parsedAddress));
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName: readLegalName(rec),
    fiscalYearEnd: parseFiscalYearEnd(rec),
    accountingMethod: parseAccountingMethod(rec),
    address: addressObjectOf(parsedAddress),
    addressText: addressTextOf(parsedAddress),
    stateRegistrations: parseStateRegistrations(rec),
    disk: cloneProfileRecord(rec),
    ...identityFields(rec),
    ...kindFields(rec),
    ...(state.length > 0 ? { state } : {}),
  };
}

function parseProfile(raw: unknown): EntityProfile {
  const rec = asProfileRecord(raw);
  walkForbiddenKeys(rec);
  readSchemaVersion(rec, ENTITY_PROFILE_SCHEMA);
  return buildProfile(rec);
}

/** Validate a parsed entity-profile document and return sanitized client metadata. */
export function validateEntityProfile(raw: unknown): EntityProfile {
  try {
    return parseProfile(raw);
  } catch (err: unknown) {
    const message = err instanceof Error ? maskedProfileMessage(err.message) : 'Invalid entity-profile';
    if (err instanceof WorkpapersError) fail(err.code, message);
    fail('INVALID_INPUT', message);
  }
}
