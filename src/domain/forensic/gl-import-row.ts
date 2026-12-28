/**
 * Map one untrusted GL row onto a sanitized integer-cent posting.
 */
import {
  assertIsoDate,
  assertNonEmptyText,
  assertSafeId,
  fail,
  neutralizeCsvCell,
} from '../../core/index.ts';
import { csvFieldToCents, jsonFieldToCents } from '../tb-import-money.ts';
import { normalizeTbKey } from '../tb-import-row.ts';
import type { ForensicGlLine } from './types.ts';

const MAX_MEMO = 200;
const MAX_VENDOR = 120;
const MAX_ID_LEN = 64;
const MAX_ACCOUNT_NAME_LEN = 160;

function lookup(rec: Readonly<Record<string, unknown>>, keys: readonly string[]): unknown {
  const map = new Map<string, unknown>();
  for (const [key, value] of Object.entries(rec)) map.set(normalizeTbKey(key), value);
  for (const alias of keys) {
    const hit = map.get(alias);
    if (hit !== undefined && hit !== null && hit !== '') return hit;
  }
  return undefined;
}

function asText(raw: unknown, label: string): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw === 'string') return raw;
  fail('INVALID_INPUT', 'GL ' + label + ' must be text');
}

function textOf(raw: unknown, fallback: string, label: string, maxLen: number): string {
  if (raw === undefined) return fallback;
  const trimmed = asText(raw, label).trim();
  if (trimmed.length === 0) return fallback;
  return neutralizeCsvCell(assertNonEmptyText(trimmed, label, maxLen));
}

function moneyOf(raw: unknown, csv: boolean, label: string): number {
  if (raw === undefined) return 0;
  if (csv) return csvFieldToCents(asText(raw, label), label);
  return jsonFieldToCents(raw, label);
}

function sidesFromAmount(amount: number): { debitCents: number; creditCents: number } {
  if (amount >= 0) return { debitCents: amount, creditCents: 0 };
  return { debitCents: 0, creditCents: -amount };
}

function resolveSides(rec: Readonly<Record<string, unknown>>, csv: boolean): { debitCents: number; creditCents: number } {
  const debitRaw = lookup(rec, ['debitcents', 'debit', 'dr']);
  const creditRaw = lookup(rec, ['creditcents', 'credit', 'cr']);
  if (debitRaw !== undefined || creditRaw !== undefined) {
    return { debitCents: moneyOf(debitRaw, csv, 'debit'), creditCents: moneyOf(creditRaw, csv, 'credit') };
  }
  const amountRaw = lookup(rec, ['amountcents', 'amount', 'signedamount']);
  if (amountRaw === undefined) fail('INVALID_INPUT', 'GL row missing debit/credit or amount');
  return sidesFromAmount(moneyOf(amountRaw, csv, 'amount'));
}

function requireCode(rec: Readonly<Record<string, unknown>>): string {
  const codeRaw = lookup(rec, ['accountcode', 'code', 'account', 'acct', 'accountnumber']);
  if (codeRaw === undefined) fail('INVALID_INPUT', 'GL row missing account code');
  return assertSafeId(asText(codeRaw, 'accountCode').trim(), 'accountCode');
}

function requireDate(rec: Readonly<Record<string, unknown>>): string {
  const dateRaw = lookup(rec, ['date', 'txndate', 'postingdate', 'transactiondate']);
  if (typeof dateRaw !== 'string') fail('INVALID_INPUT', 'GL row missing date');
  return assertIsoDate(dateRaw.trim(), 'glDate');
}

/** Map one untrusted GL object or CSV record onto a canonical posting. */
export function mapGlRow(raw: unknown, csv: boolean, index: number): ForensicGlLine {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('INVALID_INPUT', 'Each GL row must be an object');
  }
  const rec = raw as Record<string, unknown>;
  const sides = resolveSides(rec, csv);
  if (sides.debitCents < 0 || sides.creditCents < 0) fail('INVALID_MONEY', 'GL debit/credit cannot be negative');
  const accountCode = requireCode(rec);
  return {
    lineId: textOf(lookup(rec, ['lineid', 'id', 'splitid']), 'GL-' + String(index + 1), 'lineId', MAX_ID_LEN),
    txnId: textOf(lookup(rec, ['txnid', 'transactionid', 'entryid', 'journalid', 'num', 'ref']), 'TXN-' + String(index + 1), 'txnId', MAX_ID_LEN),
    date: requireDate(rec),
    accountCode,
    accountName: textOf(lookup(rec, ['accountname', 'name']), accountCode, 'accountName', MAX_ACCOUNT_NAME_LEN),
    debitCents: sides.debitCents,
    creditCents: sides.creditCents,
    memo: textOf(lookup(rec, ['memo', 'description', 'narration', 'details']), '', 'memo', MAX_MEMO),
    vendor: textOf(lookup(rec, ['vendor', 'payee', 'entity']), '', 'vendor', MAX_VENDOR),
  };
}
