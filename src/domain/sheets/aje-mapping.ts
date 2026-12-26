/**
 * Validation and persistence helpers for Custom Sheet AJE mappings (spec 8).
 */
import { fail } from '../../core/index.ts';
import { assertSafeCellKey } from './limits.ts';
import type { AjeMapping, CustomSheet } from './types.ts';

const MAX_MAPPINGS = 500;
const MAX_ACCOUNT_LEN = 120;
const WHEN_NEGATIVE: ReadonlySet<string> = new Set(['swap', 'skip', 'error']);

/** Validate mapping account codes and cell key. */
export function assertMappingShape(mapping: AjeMapping): void {
  assertSafeCellKey(mapping.amountCell);
  const fields = [mapping.debitAccountCode, mapping.creditAccountCode, mapping.debitAccountName, mapping.creditAccountName];
  if (fields.some((f) => typeof f !== 'string' || f.trim() === '' || f.length > MAX_ACCOUNT_LEN)) {
    fail('INVALID_INPUT', 'AJE mapping ' + mapping.mappingId + ' needs debit and credit accounts');
  }
  if (!WHEN_NEGATIVE.has(mapping.whenNegative)) fail('INVALID_INPUT', 'Invalid whenNegative on mapping ' + mapping.mappingId);
}

function asMappingObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) fail('INVALID_INPUT', 'AJE mapping must be an object');
  return raw as Record<string, unknown>;
}

function toWhenNegative(raw: string): AjeMapping['whenNegative'] {
  if (raw === 'skip' || raw === 'error') return raw;
  if (raw !== 'swap') fail('INVALID_INPUT', 'whenNegative must be swap, skip, or error');
  return 'swap';
}

/** Validate and normalize an untrusted AJE mapping payload (HTTP/CLI). */
export function normalizeAjeMapping(raw: unknown, fallbackId: string): AjeMapping {
  const obj = asMappingObject(raw);
  const str = (key: string): string => {
    const v = obj[key];
    return typeof v === 'string' ? v.trim() : '';
  };
  const whenNegative = str('whenNegative') || 'swap';
  const mapping: AjeMapping = {
    mappingId: (str('mappingId') || fallbackId).slice(0, 64),
    amountCell: assertSafeCellKey(str('amountCell')),
    debitAccountCode: str('debitAccountCode'),
    debitAccountName: str('debitAccountName') || str('debitAccountCode'),
    creditAccountCode: str('creditAccountCode'),
    creditAccountName: str('creditAccountName') || str('creditAccountCode'),
    memo: str('memo').slice(0, 400),
    whenNegative: toWhenNegative(whenNegative),
    ...(obj['includeWhenImmaterial'] === true ? { includeWhenImmaterial: true } : {}),
  };
  assertMappingShape(mapping);
  return mapping;
}

/** Add or replace (by mappingId) an AJE mapping on a sheet; caller saves with revision check. */
export function upsertAjeMapping(sheet: CustomSheet, mapping: AjeMapping): CustomSheet {
  const rest = sheet.ajeMappings.filter((m) => m.mappingId !== mapping.mappingId);
  if (rest.length >= MAX_MAPPINGS) fail('SHEET_LIMIT', 'Too many AJE mappings');
  return { ...sheet, ajeMappings: [...rest, mapping] };
}

/** Remove an AJE mapping by id; caller saves with revision check. */
export function removeAjeMapping(sheet: CustomSheet, mappingId: string): CustomSheet {
  return { ...sheet, ajeMappings: sheet.ajeMappings.filter((m) => m.mappingId !== mappingId) };
}

