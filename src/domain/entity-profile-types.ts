/**
 * Shared workspace entity profile (`sovereign.entity-profile.v1`).
 * Sibling modules read and write the same `entity-profile.json` file.
 */

/** Canonical schema tag for the shared workspace entity profile. */
export const ENTITY_PROFILE_SCHEMA = 'sovereign.entity-profile.v1';

/** Filename of the shared workspace entity profile. */
export const ENTITY_PROFILE_FILENAME = 'entity-profile.json';

/** Hard cap for entity-profile.json reads (64 KiB). */
export const ENTITY_PROFILE_MAX_BYTES = 65_536;

/** Mutable on-disk entity-profile document, including unknown sibling keys. */
export interface EntityProfileDisk {
  [field: string]: unknown;
}

/** Canonical legal entity types, plus `estate` as a passthrough token. */
export type EntityType =
  | 'sole_prop'
  | 'smllc'
  | 'partnership'
  | 's_corp'
  | 'c_corp'
  | 'llc_multi'
  | 'nonprofit'
  | 'trust'
  | 'individual'
  | 'estate';

/** Cash, accrual, or hybrid books basis recorded on the shared profile. */
export type AccountingMethod = 'cash' | 'accrual' | 'hybrid';

/** Canonical postal address object. */
export interface EntityProfileAddress {
  readonly line1: string;
  readonly line2?: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country?: string;
}

/** One state registration row on the shared profile. */
export interface StateRegistration {
  readonly state: string;
  readonly accountType: string;
  readonly accountNumber: string;
  readonly effectiveDate?: string;
}

/** Shared workspace identity used to pre-fill Sovereign suite modules. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly legalName: string;
  readonly dbaName?: string;
  readonly companyId?: string;
  readonly clientId?: string;
  readonly ein?: string;
  readonly tin?: string;
  readonly entityType?: string;
  readonly entityTypeRaw?: string;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: AccountingMethod;
  readonly state?: string;
  readonly address: EntityProfileAddress;
  readonly addressText: string;
  readonly taxYear?: number;
  readonly stateRegistrations: readonly StateRegistration[];
  readonly phone?: string;
  readonly email?: string;
  readonly disk: Readonly<Record<string, unknown>>;
}
