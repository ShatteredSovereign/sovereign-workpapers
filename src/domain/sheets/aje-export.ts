/**
 * Balanced AJE export mapping for Custom Workpaper Sheets (spec 8, WP-CS-15, FM-023, FM-024).
 * Maps amount cells to debit/credit GL pairs and emits deterministic sovereign.accounting.aje.v1 JSON.
 */
import { createHash } from 'node:crypto';
import { fail, sumCents } from '../../core/index.ts';
import { assertClientAclAllowed, assertWorkpapersActionAllowed } from '../../module-contract/index.ts';
import type { AccountingAjeLine, SovereignAccountingAje } from '../wip.ts';
import { assertMappingShape } from './aje-mapping.ts';
import { persistSheetAjeExport } from './aje-persist.ts';
import { fixed8ToCents } from './formula/fixed-point.ts';
import { assertSafeSheetId, assertWpRef } from './limits.ts';
import { loadSheet, recalcWorkbook } from './store.ts';
import type { SheetAccess } from '../store.ts';
import type { AjeMapping, CustomSheet, EvaluatedWorkbook } from './types.ts';

/** Outcome of building an AJE from sheet mappings. */
export interface SheetAjeResult {
  readonly aje: SovereignAccountingAje;
  readonly skipped: readonly string[];
}

/** Persisted AJE export outcome. */
export interface SheetAjeExport extends SheetAjeResult {
  readonly filePath: string;
  readonly sha256: string;
}

const IDEMPOTENCY_HEX_LEN = 16;
const MAX_MAPPINGS = 500;

interface MappingAmount {
  readonly cents: number;
  readonly error: string | null;
}

function mappingAmount(mapping: AjeMapping, evaluated: EvaluatedWorkbook): MappingAmount {
  const key = mapping.amountCell.toUpperCase();
  const value = evaluated.values.get(key);
  if (value === undefined || value.k === 'blank') return { cents: 0, error: null };
  if (value.k === 'err') return { cents: 0, error: value.code };
  if (value.k !== 'num') return { cents: 0, error: '#VALUE!' };
  return { cents: fixed8ToCents(value.v), error: null };
}

function materialityFor(ctx: SheetAccess, clientId: string): number {
  const books = ctx.store.clientBooks === undefined ? undefined : new Map(Object.entries(ctx.store.clientBooks)).get(clientId);
  const m = books?.materialityCents;
  return typeof m === 'number' && Number.isSafeInteger(m) && m >= 0 ? m : 0;
}

interface LineSpec {
  readonly account: readonly [string, string];
  readonly debitCents: number;
  readonly creditCents: number;
  readonly memo: string;
}

function line(spec: LineSpec): AccountingAjeLine {
  const [accountCode, accountName] = spec.account;
  return { accountCode, accountName, debitCents: spec.debitCents, creditCents: spec.creditCents, memo: spec.memo };
}

interface PairDecision {
  readonly debitFirst: boolean;
  readonly amount: number;
  readonly skip: boolean;
}

function decideSign(mapping: AjeMapping, cents: number): PairDecision {
  if (cents >= 0) return { debitFirst: true, amount: cents, skip: false };
  if (mapping.whenNegative === 'error') fail('INVALID_INPUT', 'Mapping ' + mapping.mappingId + ' amount is negative');
  if (mapping.whenNegative === 'skip') return { debitFirst: true, amount: 0, skip: true };
  return { debitFirst: false, amount: -cents, skip: false };
}

function appendMappingLines(
  lines: AccountingAjeLine[],
  mapping: AjeMapping,
  decision: PairDecision,
): void {
  const debit = [mapping.debitAccountCode, mapping.debitAccountName] as const;
  const credit = [mapping.creditAccountCode, mapping.creditAccountName] as const;
  const first = decision.debitFirst ? debit : credit;
  const second = decision.debitFirst ? credit : debit;
  lines.push(line({ account: first, debitCents: decision.amount, creditCents: 0, memo: mapping.memo }));
  lines.push(line({ account: second, debitCents: 0, creditCents: decision.amount, memo: mapping.memo }));
}


function processMapping(
  mapping: AjeMapping,
  env: { evaluated: EvaluatedWorkbook; materiality: number; lines: AccountingAjeLine[]; skipped: string[] },
): void {
  assertMappingShape(mapping);
  const amount = mappingAmount(mapping, env.evaluated);
  if (amount.error !== null) {
    fail('INVALID_INPUT', 'AJE mapping ' + mapping.mappingId + ' amount cell ' + mapping.amountCell + ' evaluates to ' + amount.error);
  }
  if (amount.cents === 0) {
    env.skipped.push(mapping.mappingId + ': zero amount');
    return;
  }
  if (Math.abs(amount.cents) <= env.materiality && mapping.includeWhenImmaterial !== true) {
    env.skipped.push(mapping.mappingId + ': immaterial');
    return;
  }
  const decision = decideSign(mapping, amount.cents);
  if (decision.skip) {
    env.skipped.push(mapping.mappingId + ': negative skipped');
    return;
  }
  appendMappingLines(env.lines, mapping, decision);
}

function idempotencyKey(clientId: string, sheet: CustomSheet, lines: readonly AccountingAjeLine[]): string {
  const canonical = JSON.stringify({ clientId, wpRef: sheet.wpRef, periodEnd: sheet.periodEnd, lines });
  return 'aje-sheet-' + createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, IDEMPOTENCY_HEX_LEN);
}

/** Build a balanced sovereign.accounting.aje.v1 entry from a sheet's AJE mappings. */
export function buildSheetAje(
  clientId: string,
  sheet: CustomSheet,
  evaluated: EvaluatedWorkbook,
  materialityCents: number,
): SheetAjeResult {
  if (sheet.ajeMappings.length === 0) fail('INVALID_INPUT', 'Sheet ' + sheet.wpRef + ' has no AJE mappings');
  if (sheet.ajeMappings.length > MAX_MAPPINGS) fail('SHEET_LIMIT', 'Too many AJE mappings');
  const env = { evaluated, materiality: materialityCents, lines: [] as AccountingAjeLine[], skipped: [] as string[] };
  for (const mapping of sheet.ajeMappings) processMapping(mapping, env);
  const totalDebitCents = sumCents(env.lines.map((l) => l.debitCents));
  const totalCreditCents = sumCents(env.lines.map((l) => l.creditCents));
  if (totalDebitCents !== totalCreditCents) fail('AJE_UNBALANCED', 'AJE debits ' + String(totalDebitCents) + ' != credits ' + String(totalCreditCents));
  return {
    aje: {
      schema: 'sovereign.accounting.aje.v1',
      idempotencyKey: idempotencyKey(clientId, sheet, env.lines),
      entryDate: sheet.periodEnd,
      workpaperRef: sheet.wpRef,
      description: 'Adjusting journal entries from custom workpaper ' + sheet.wpRef + ' (' + sheet.title + ')',
      lines: env.lines,
      totalDebitCents,
      totalCreditCents,
    },
    skipped: env.skipped,
  };
}

function gateExportAje(ctx: SheetAccess, clientId: string): string {
  assertWorkpapersActionAllowed(ctx.seat.role, 'export_aje');
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  return safeClient;
}

/** Build, atomically persist, and audit the balanced AJE export for a custom sheet (export_aje + ACL). */
export function exportSheetAje(ctx: SheetAccess, clientId: string, wpRef: string): SheetAjeExport {
  const safeClient = gateExportAje(ctx, clientId);
  const safeRef = assertWpRef(wpRef);
  const loaded = loadSheet(ctx, safeClient, safeRef);
  const evaluated = recalcWorkbook(ctx, safeClient, safeRef);
  const result = buildSheetAje(safeClient, loaded.sheet, evaluated, materialityFor(ctx, safeClient));
  const persisted = persistSheetAjeExport(ctx, safeClient, safeRef, result);
  return { ...result, ...persisted };
}

export { normalizeAjeMapping, removeAjeMapping, upsertAjeMapping } from './aje-mapping.ts';
