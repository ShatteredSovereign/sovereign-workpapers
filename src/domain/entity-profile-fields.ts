/**
 * Scalar field readers and read-alias resolution for entity-profile.json.
 */
import { fail, stripBidiAndControl } from '../core/index.ts';
import { asProfileRecord } from './entity-profile-safety.ts';

/** Reads an optional string, treating null as absent. */
export function optionalString(value: unknown, key: string, max: number): string | undefined {
  const rec = asProfileRecord(value);
  const raw = rec[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') fail('INVALID_INPUT', 'entity-profile.json ' + key + ' must be a string.');
  const text = stripBidiAndControl(raw);
  if (text.length > max) fail('INVALID_INPUT', 'entity-profile.json ' + key + ' is invalid.');
  return text;
}

function aliasConflict(canonical: string, alias: string): never {
  fail('INVALID_INPUT', 'entity-profile.json ' + canonical + ' and ' + alias + ' must match.');
}

/** Picks a canonical string or its read alias; conflicting values fail closed. */
export function pickAliasedString(
  value: unknown,
  canonical: string,
  alias: string,
  max: number,
): string | undefined {
  const rec = asProfileRecord(value);
  const primary = optionalString(rec, canonical, max);
  const secondary = optionalString(rec, alias, max);
  if (primary !== undefined && secondary !== undefined && primary !== secondary) {
    aliasConflict(canonical, alias);
  }
  return primary ?? secondary;
}

/** Reads schemaVersion, accepting `schema` as a read alias. */
export function readSchemaVersion(value: unknown, expected: string): string {
  const rec = asProfileRecord(value);
  const version = rec['schemaVersion'];
  const schema = rec['schema'];
  if (version !== undefined && schema !== undefined && version !== schema) {
    fail('INVALID_INPUT', 'entity-profile.json schema and schemaVersion must match.');
  }
  const resolved = version ?? schema;
  if (resolved !== expected) {
    fail('SCHEMA_MISMATCH', 'entity-profile.json schemaVersion must be sovereign.entity-profile.v1.');
  }
  return expected;
}

/** Reads an optional integer in `[min, max]`. */
export function optionalInt(value: unknown, key: string, min: number, max: number): number | undefined {
  const rec = asProfileRecord(value);
  const raw = rec[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    fail('INVALID_INPUT', 'entity-profile.json ' + key + ' must be an integer from ' + String(min) + ' to ' + String(max) + '.');
  }
  return raw;
}
