/**
 * Fail-closed validator for sovereign.entity-profile.v1 documents.
 * Unknown schema versions, missing identity fields, and pollution keys are rejected.
 */
import { assertNonEmptyText, fail, WorkpapersError } from '../core/index.ts';
import { maskedProfileMessage } from './entity-profile-mask.ts';
import {
  asProfileObject,
  optionalAccountingMethod,
  optionalFiscalYearEnd,
  optionalProfileEin,
  optionalProfileEmail,
  optionalProfileString,
  readProfileAddress,
  requiredProfileString,
  walkForbiddenProfileKeys,
  type EntityProfileAddress,
} from './entity-profile-shape.ts';

/** Canonical schema tag for shared Sovereign entity profiles. */
export const ENTITY_PROFILE_SCHEMA = 'sovereign.entity-profile.v1';

const MAX_NAME_LEN = 120;
const MAX_PHONE_LEN = 32;
const MAX_TYPE_LEN = 64;

/** Validated client/engagement metadata extracted from an entity profile. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly legalName: string;
  readonly address: EntityProfileAddress;
  readonly dbaName?: string;
  readonly ein?: string;
  readonly entityType?: string;
  readonly fiscalYearEnd?: string;
  readonly accountingMethod?: 'cash' | 'accrual';
  readonly phone?: string;
  readonly email?: string;
}

function schemaVersionOf(root: Record<string, unknown>): typeof ENTITY_PROFILE_SCHEMA {
  const version = root['schemaVersion'] ?? root['schema'];
  if (version !== ENTITY_PROFILE_SCHEMA) {
    fail('SCHEMA_MISMATCH', 'Unsupported entity-profile schemaVersion: ' + String(version));
  }
  return ENTITY_PROFILE_SCHEMA;
}

function optionalNamed(party: unknown, key: string, maxLen: number): string | undefined {
  const raw = optionalProfileString(party, key);
  return raw === undefined ? undefined : assertNonEmptyText(raw, key, maxLen);
}

function assignOptional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined ? {} : { [key]: value } as Partial<Record<K, string>>;
}

function buildProfile(schemaVersion: typeof ENTITY_PROFILE_SCHEMA, party: unknown): EntityProfile {
  const method = optionalAccountingMethod(optionalProfileString(party, 'accountingMethod'));
  return {
    schemaVersion,
    legalName: assertNonEmptyText(requiredProfileString(party, 'legalName'), 'legalName', MAX_NAME_LEN),
    address: readProfileAddress(party),
    ...assignOptional('dbaName', optionalNamed(party, 'dbaName', MAX_NAME_LEN)),
    ...assignOptional('ein', optionalProfileEin(optionalProfileString(party, 'ein'))),
    ...assignOptional('entityType', optionalNamed(party, 'entityType', MAX_TYPE_LEN)),
    ...assignOptional('fiscalYearEnd', optionalFiscalYearEnd(optionalProfileString(party, 'fiscalYearEnd'))),
    ...(method !== undefined ? { accountingMethod: method } : {}),
    ...assignOptional('phone', optionalNamed(party, 'phone', MAX_PHONE_LEN)),
    ...assignOptional('email', optionalProfileEmail(optionalProfileString(party, 'email'))),
  };
}

function parseProfile(raw: unknown): EntityProfile {
  walkForbiddenProfileKeys(raw);
  return buildProfile(schemaVersionOf(asProfileObject(raw, 'entity-profile')), raw);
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
