/**
 * State registration rows and payrollAccountIds / stateTaxIds map aliases.
 */
import { fail } from '../core/index.ts';
import { parseUsState } from './entity-profile-address.ts';
import { optionalString } from './entity-profile-fields.ts';
import { asProfileRecord, isRecord, walkForbiddenKeys } from './entity-profile-safety.ts';
import type { StateRegistration } from './entity-profile-types.ts';

const MAX_ROWS = 64;
const MAX_ACCOUNT = 64;
const MAX_TYPE = 40;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function accountNumberOf(rec: Record<string, unknown>, index: number): string {
  const primary = optionalString(rec, 'accountNumber', MAX_ACCOUNT);
  const alias = optionalString(rec, 'registrationId', MAX_ACCOUNT);
  if (primary !== undefined && alias !== undefined && primary !== alias) {
    fail('INVALID_INPUT', 'entity-profile.json stateRegistrations[' + String(index) + '] accountNumber and registrationId must match.');
  }
  const value = primary ?? alias ?? '';
  if (value.length === 0) {
    fail('INVALID_INPUT', 'entity-profile.json stateRegistrations[' + String(index) + '].accountNumber is required.');
  }
  return value;
}

function parseEffectiveDate(value: unknown, index: number): string | undefined {
  const effectiveDate = optionalString(value, 'effectiveDate', 10);
  if (effectiveDate === undefined || effectiveDate.length === 0) return undefined;
  if (!ISO_DATE.test(effectiveDate)) {
    fail('INVALID_INPUT', 'entity-profile.json stateRegistrations[' + String(index) + '].effectiveDate must be YYYY-MM-DD.');
  }
  return effectiveDate;
}

function parseRow(value: unknown, index: number): StateRegistration {
  if (!isRecord(value)) fail('INVALID_INPUT', 'entity-profile.json stateRegistrations[' + String(index) + '] must be an object.');
  walkForbiddenKeys(value);
  const state = parseUsState(optionalString(value, 'state', 2) ?? '', 'stateRegistrations[' + String(index) + '].state');
  if (state.length === 0) fail('INVALID_INPUT', 'entity-profile.json stateRegistrations[' + String(index) + '].state is required.');
  const accountType = optionalString(value, 'accountType', MAX_TYPE) ?? 'state';
  const effectiveDate = parseEffectiveDate(value, index);
  return {
    state,
    accountType,
    accountNumber: accountNumberOf(value, index),
    ...(effectiveDate === undefined ? {} : { effectiveDate }),
  };
}

function parseArray(raw: unknown): StateRegistration[] {
  if (!Array.isArray(raw)) fail('INVALID_INPUT', 'entity-profile.json stateRegistrations must be an array.');
  if (raw.length > MAX_ROWS) fail('INVALID_INPUT', 'entity-profile.json stateRegistrations exceeds 64 entries.');
  return raw.map((item, index) => parseRow(item, index));
}

function parseMap(raw: unknown, label: string, accountType: string): StateRegistration[] {
  if (raw === undefined || raw === null) return [];
  if (!isRecord(raw)) fail('INVALID_INPUT', 'entity-profile.json ' + label + ' must be an object.');
  walkForbiddenKeys(raw);
  const rows: StateRegistration[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') fail('INVALID_INPUT', 'entity-profile.json ' + label + '.' + key + ' must be a string.');
    const state = parseUsState(key.slice(0, 2), label + '.' + key);
    rows.push({ state, accountType, accountNumber: value.trim() });
  }
  return rows;
}

/** Reads stateRegistrations, falling back to stateTaxIds / payrollAccountIds maps. */
export function parseStateRegistrations(value: unknown): readonly StateRegistration[] {
  const rec = asProfileRecord(value);
  if (rec['stateRegistrations'] !== undefined && rec['stateRegistrations'] !== null) {
    return parseArray(rec['stateRegistrations']);
  }
  return [
    ...parseMap(rec['stateTaxIds'], 'stateTaxIds', 'stateTax'),
    ...parseMap(rec['payrollAccountIds'], 'payrollAccountIds', 'payroll'),
  ];
}
