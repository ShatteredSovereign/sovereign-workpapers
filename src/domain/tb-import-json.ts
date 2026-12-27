/**
 * Unwrap sovereign-accounting Trial Balance JSON envelopes into row objects.
 */
import { fail, parseJsonSafe } from '../core/index.ts';

const MAX_UNWRAP_DEPTH = 4;
const ROW_KEYS: readonly string[] = ['trialBalance', 'rows', 'accounts', 'lines'];

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function rowsFromRecord(rec: Record<string, unknown>): unknown[] | undefined {
  for (const key of ROW_KEYS) {
    const value = rec[key];
    if (Array.isArray(value)) return value as unknown[];
  }
  const six = asRecord(rec['sixColumnTrialBalance']);
  if (six === undefined || !Array.isArray(six['rows'])) return undefined;
  return six['rows'] as unknown[];
}

function unwrapContent(rec: Record<string, unknown>, depth: number): unknown[] | undefined {
  const content = rec['content'];
  if (typeof content !== 'string' || content.trim() === '') return undefined;
  return extractTrialBalanceRows(parseJsonSafe(content), depth + 1);
}

function unwrapData(rec: Record<string, unknown>, depth: number): unknown[] | undefined {
  if (rec['ok'] === false) fail('INVALID_INPUT', 'Trial Balance JSON envelope reported ok=false');
  if (rec['data'] === undefined) return undefined;
  return extractTrialBalanceRows(rec['data'], depth + 1);
}

/** Extract TB row objects from a bare array or a sovereign-accounting JSON envelope. */
export function extractTrialBalanceRows(parsed: unknown, depth = 0): unknown[] {
  if (depth > MAX_UNWRAP_DEPTH) fail('INVALID_INPUT', 'Trial Balance JSON envelope is nested too deeply');
  if (Array.isArray(parsed)) return parsed;
  const rec = asRecord(parsed);
  if (rec === undefined) fail('INVALID_INPUT', 'Trial Balance JSON must be an array or envelope object');
  const nested = unwrapData(rec, depth) ?? unwrapContent(rec, depth) ?? rowsFromRecord(rec);
  if (nested !== undefined) return nested;
  fail('INVALID_INPUT', 'Trial Balance JSON missing rows, accounts, lines, or trialBalance');
}
