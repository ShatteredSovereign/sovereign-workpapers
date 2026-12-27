/**
 * EIN/TIN and state-account masking for sovereign.entity-profile.v1 errors,
 * summaries, CLI, UI, API, logs, and exports.
 * Display form is always **-***XXXX for EIN/TIN and ****XXXX for state accounts.
 */
import type { EntityProfile, StateRegistration } from './entity-profile-types.ts';

const EIN_DASHED_RE = /\b\d{2}-\d{7}\b/g;
const SSN_DASHED_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const NINE_DIGIT_RE = /\b\d{9}\b/g;
const LAST4 = 4;
const MASK_PREFIX = '**-***';
const MASK_EMPTY = '**-*******';
const ACCOUNT_MASK = '****';

function resetGlobal(pattern: RegExp): void {
  pattern.lastIndex = 0;
}

function hasRawTin(text: string): boolean {
  resetGlobal(EIN_DASHED_RE);
  resetGlobal(SSN_DASHED_RE);
  resetGlobal(NINE_DIGIT_RE);
  return EIN_DASHED_RE.test(text) || SSN_DASHED_RE.test(text) || NINE_DIGIT_RE.test(text);
}

/** Mask an EIN/TIN to **-***XXXX using the last four digits. */
export function maskEinTin(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < LAST4) return MASK_EMPTY;
  return MASK_PREFIX + digits.slice(-LAST4);
}

/** Mask a state account / registration number as ****XXXX. */
export function maskStateAccount(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= LAST4) return ACCOUNT_MASK;
  return ACCOUNT_MASK + trimmed.slice(-LAST4);
}

/** Replace hyphenated and 9-digit TIN patterns in free text. */
export function maskProfileText(raw: string): string {
  return raw
    .replace(EIN_DASHED_RE, (match) => maskEinTin(match))
    .replace(SSN_DASHED_RE, (match) => maskEinTin(match))
    .replace(NINE_DIGIT_RE, (match) => maskEinTin(match));
}

/** Mask text and collapse any residual raw TIN to a generic failure string. */
export function maskedProfileMessage(raw: string): string {
  const masked = maskProfileText(raw);
  return hasRawTin(masked) ? 'Invalid entity-profile' : masked;
}

function maskRegistration(row: StateRegistration): StateRegistration {
  return { ...row, accountNumber: maskStateAccount(row.accountNumber) };
}

/** Display-safe entity profile with identifiers masked. */
export interface MaskedSharedEntityProfile {
  readonly schemaVersion: EntityProfile['schemaVersion'];
  readonly legalName: string;
  readonly dbaName?: string;
  readonly companyId?: string;
  readonly clientId?: string;
  readonly ein: string;
  readonly tin: string;
  readonly entityType?: string;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: EntityProfile['accountingMethod'];
  readonly state?: string;
  readonly address: EntityProfile['address'];
  readonly taxYear?: number;
  readonly stateRegistrations: readonly StateRegistration[];
}

function maskedId(value: string | undefined): string {
  return value === undefined || value.length === 0 ? '' : maskEinTin(value);
}

/** Returns a display-safe copy of a validated entity profile. */
export function maskSharedEntityProfile(profile: EntityProfile): MaskedSharedEntityProfile {
  return {
    schemaVersion: profile.schemaVersion,
    legalName: profile.legalName,
    ein: maskedId(profile.ein),
    tin: maskedId(profile.tin),
    fiscalYearEnd: profile.fiscalYearEnd,
    accountingMethod: profile.accountingMethod,
    address: profile.address,
    stateRegistrations: profile.stateRegistrations.map(maskRegistration),
    ...(profile.dbaName !== undefined ? { dbaName: profile.dbaName } : {}),
    ...(profile.companyId !== undefined ? { companyId: profile.companyId } : {}),
    ...(profile.clientId !== undefined ? { clientId: profile.clientId } : {}),
    ...(profile.entityType !== undefined ? { entityType: profile.entityType } : {}),
    ...(profile.state !== undefined ? { state: profile.state } : {}),
    ...(profile.taxYear !== undefined ? { taxYear: profile.taxYear } : {}),
  };
}
