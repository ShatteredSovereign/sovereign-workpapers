/**
 * Non-formula worksheet cell values (shared strings, inline/cached strings, booleans, numbers, dates).
 */
import type { SheetCell } from '../types.ts';
import type { RawCell, WorksheetParseContext } from './xlsx-cell-types.ts';
import { excelSerialToIsoDate, normalizeXlsxNumber } from './xlsx-values.ts';
import { fail, sanitizeUntrustedText } from '../../../core/index.ts';

function reject(message: string): never {
  fail('IMPORT_REJECTED', message);
}

function withFormat(cell: SheetCell, format: RawCell['format']): SheetCell {
  return format === undefined ? cell : { ...cell, format };
}

function cleanText(raw: string, stats: WorksheetParseContext['stats']): string {
  const san = sanitizeUntrustedText(raw);
  stats.strippedInvisibleCount += san.strippedInvisibleCount;
  return san.sanitized;
}

function sharedStringCell(raw: RawCell, ctx: WorksheetParseContext): SheetCell | null {
  const idx = Number(raw.value ?? '');
  if (!Number.isSafeInteger(idx) || idx < 0 || idx >= ctx.sharedStrings.length) {
    return reject('Shared string index out of range in ' + raw.key);
  }
  return textCell(ctx.sharedStrings[idx] ?? '', raw, ctx);
}

function textCell(text: string, raw: RawCell, ctx: WorksheetParseContext): SheetCell | null {
  const clean = cleanText(text, ctx.stats);
  if (clean === '') return null;
  return withFormat({ input: clean, kind: 'text' }, raw.format);
}

function numericCell(raw: RawCell): SheetCell | null {
  const value = raw.value ?? '';
  if (value.trim() === '') return null;
  const normalized = normalizeXlsxNumber(value);
  if (normalized === null) return reject('Invalid numeric value in ' + raw.key);
  if (raw.format === 'date') {
    const iso = excelSerialToIsoDate(normalized);
    if (iso !== null) return { input: iso, kind: 'text', format: 'date' };
  }
  return withFormat({ input: normalized, kind: 'number' }, raw.format);
}

function booleanCell(raw: RawCell): SheetCell {
  return withFormat({ input: raw.value === '1' ? 'TRUE' : 'FALSE', kind: 'boolean' }, raw.format);
}

type ValueReader = (raw: RawCell, ctx: WorksheetParseContext) => SheetCell | null;

const VALUE_READERS: ReadonlyMap<string, ValueReader> = new Map<string, ValueReader>([
  ['s', sharedStringCell],
  ['inlineStr', (raw, ctx) => textCell(raw.inline ?? '', raw, ctx)],
  ['str', (raw, ctx) => textCell(raw.value ?? '', raw, ctx)],
  ['b', (raw) => booleanCell(raw)],
  ['e', (raw, ctx) => textCell(raw.value ?? '', raw, ctx)],
  ['d', (raw, ctx) => textCell(raw.value ?? '', raw, ctx)],
]);

/** Convert a non-formula cell value by its OOXML type (t attribute); null for blank cells. */
export function valueCell(raw: RawCell, ctx: WorksheetParseContext): SheetCell | null {
  const reader = VALUE_READERS.get(raw.type) ?? numericCell;
  return reader(raw, ctx);
}

