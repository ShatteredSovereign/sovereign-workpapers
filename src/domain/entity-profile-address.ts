/**
 * Address parsing: canonical object or plain-string fallback.
 */
import { fail } from '../core/index.ts';
import { optionalString } from './entity-profile-fields.ts';
import { isRecord, walkForbiddenKeys } from './entity-profile-safety.ts';
import type { EntityProfileAddress } from './entity-profile-types.ts';

const MAX_LINE = 200;
const MAX_STRING = 240;
const EMPTY_ADDRESS: EntityProfileAddress = { line1: '', city: '', state: '', postalCode: '' };

const US_STATES: ReadonlySet<string> = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL',
  'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
  'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH',
  'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
  'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI',
  'WY',
]);

/** True when `code` is a 2-letter US state or DC. */
export function isUsStateOrDc(code: string): boolean {
  return US_STATES.has(code.trim().toUpperCase());
}

/** Parses an optional 2-letter US state / DC code. */
export function parseUsState(raw: string, label: string): string {
  if (raw.length === 0) return '';
  const code = raw.trim().toUpperCase();
  if (!isUsStateOrDc(code)) fail('INVALID_INPUT', 'entity-profile.json ' + label + ' must be a US state or DC code.');
  return code;
}

function aliasedLine(rec: Record<string, unknown>, canonical: string, alias: string): string {
  const primary = optionalString(rec, canonical, MAX_LINE);
  const secondary = optionalString(rec, alias, MAX_LINE);
  if (primary !== undefined && secondary !== undefined && primary !== secondary) {
    fail('INVALID_INPUT', 'entity-profile.json address.' + canonical + ' and address.' + alias + ' must match.');
  }
  return primary ?? secondary ?? '';
}

function parseAddressObject(rec: Record<string, unknown>): EntityProfileAddress {
  walkForbiddenKeys(rec);
  const line2 = optionalString(rec, 'line2', MAX_LINE);
  const country = optionalString(rec, 'country', MAX_LINE);
  const stateRaw = optionalString(rec, 'state', 2) ?? '';
  return {
    line1: aliasedLine(rec, 'line1', 'street'),
    city: optionalString(rec, 'city', MAX_LINE) ?? '',
    state: parseUsState(stateRaw, 'address.state'),
    postalCode: aliasedLine(rec, 'postalCode', 'zip'),
    ...(line2 !== undefined && line2.length > 0 ? { line2 } : {}),
    ...(country !== undefined && country.length > 0 ? { country } : {}),
  };
}

/** Flattens a string or object address for display. */
export function addressTextOf(address: string | EntityProfileAddress): string {
  if (typeof address === 'string') return address;
  const parts = [address.line1, address.line2, address.city, address.state, address.postalCode]
    .filter((part) => part !== undefined && part.length > 0);
  return parts.join(', ');
}

/** View address as an object, exposing a string fallback as `line1`. */
export function addressObjectOf(address: string | EntityProfileAddress): EntityProfileAddress {
  if (typeof address !== 'string') return address;
  return { ...EMPTY_ADDRESS, line1: address };
}

/** Parses address as a string fallback or canonical object. */
export function parseProfileAddress(raw: unknown): string | EntityProfileAddress {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'string') {
    const value = raw.trim();
    if (value.length > MAX_STRING) fail('INVALID_INPUT', 'entity-profile.json address is invalid.');
    return value;
  }
  if (!isRecord(raw)) fail('INVALID_INPUT', 'entity-profile.json address must be a string or object.');
  return parseAddressObject(raw);
}

/** Reads address.state when address is an object. */
export function addressStateOf(address: string | EntityProfileAddress): string {
  return typeof address === 'string' ? '' : address.state;
}

export { EMPTY_ADDRESS };
