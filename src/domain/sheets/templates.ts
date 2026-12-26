/**
 * Firm Template export, listing, and template-based sheet creation (D3, WP-CS-16).
 */
import { existsSync, readdirSync } from 'node:fs';
import {
  assertInsideRoot,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../../core/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  canPerformReviewAction,
} from '../../module-contract/index.ts';
import { appendAuditEntry } from '../audit.ts';
import { saveStore } from '../store.ts';
import { SHEET_LIMITS, assertSafeSheetId } from './limits.ts';
import { getStarterTemplate } from './starter-templates.ts';
import { createSheet, loadSheet } from './store.ts';
import { resolveFirmTemplatePath, sha256Utf8 } from './store-paths.ts';
import type { SheetAccess } from '../store.ts';
import type { FirmTemplate, SheetCell, SheetRecord } from './types.ts';

/** Input for creating a client sheet from a starter or firm template. */
export interface CreateFromTemplateInput {
  readonly clientId: string;
  readonly templateId: string;
  readonly title?: string;
  readonly periodEnd: string;
  readonly wpRef?: string;
}

function stripCellForTemplate(cell: SheetCell): SheetCell {
  const copy: Record<string, unknown> = { ...cell };
  delete copy['note'];
  if (cell.kind === 'number') {
    return { ...copy, input: '', kind: 'blank' };
  }
  return copy as SheetCell;
}

function stripClientValuesForTemplate(cells: Readonly<Record<string, SheetCell>>): Record<string, SheetCell> {
  return Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, stripCellForTemplate(cell)]));
}

function parseFirmTemplateFile(filePath: string): FirmTemplate {
  const raw = readBoundedUtf8(filePath, SHEET_LIMITS.MAX_SHEET_BYTES);
  const parsed = parseJsonSafe(raw) as Partial<FirmTemplate>;
  if (parsed.kind !== 'sovereign.workpapers.firm-template' || typeof parsed.templateId !== 'string') {
    fail('INVALID_INPUT', 'Invalid firm template file');
  }
  return parsed as FirmTemplate;
}

/** Save a client sheet as a Firm Template, stripping client numeric values & review data (D3). */
export function saveFirmTemplate(
  ctx: SheetAccess,
  clientId: string,
  wpRef: string,
  templateId: string,
): { readonly template: FirmTemplate; readonly filePath: string } {
  if (!canPerformReviewAction(ctx.seat.role, 'save_firm_template')) fail('UNAUTHORIZED', 'Only partner or owner may save firm templates');
  assertWorkpapersActionAllowed(ctx.seat.role, 'view_workpapers');
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  const { sheet } = loadSheet(ctx, safeClient, wpRef);
  const template: FirmTemplate = {
    schemaVersion: '1.0',
    kind: 'sovereign.workpapers.firm-template',
    templateId: assertSafeSheetId(templateId, 'templateId'),
    title: sheet.title,
    grid: sheet.grid,
    cells: stripClientValuesForTemplate(sheet.cells),
    columns: sheet.columns,
    rows: sheet.rows,
    tieBindings: sheet.tieBindings,
    ajeMappings: sheet.ajeMappings,
    print: sheet.print,
    savedBySeatId: ctx.seat.seatId,
    savedAtUtc: new Date().toISOString(),
  };
  const filePath = resolveFirmTemplatePath(ctx.dataDir, template.templateId);
  writeJsonAtomic(filePath, template);
  appendAuditEntry(ctx.store.auditLog, {
    seatId: ctx.seat.seatId,
    action: 'FIRM_TEMPLATE_SAVED',
    clientId: safeClient,
    sha256: sha256Utf8(JSON.stringify(template)),
    detail: 'Saved firm template "' + template.templateId + '" from ' + sheet.wpRef,
  });
  saveStore(ctx.dataDir, ctx.store);
  return { template, filePath };
}

/** List all saved Firm Templates in <dataDir>/firm-templates/. */
export function listFirmTemplates(ctx: SheetAccess): readonly FirmTemplate[] {
  assertWorkpapersActionAllowed(ctx.seat.role, 'view_workpapers');
  const dir = assertInsideRoot(ctx.dataDir, 'firm-templates');
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  return files.map((file) => parseFirmTemplateFile(assertInsideRoot(dir, file)));
}

/** Load one saved Firm Template by templateId, or undefined if absent. */
export function loadFirmTemplate(ctx: SheetAccess, templateId: string): FirmTemplate | undefined {
  assertWorkpapersActionAllowed(ctx.seat.role, 'view_workpapers');
  const safeId = assertSafeSheetId(templateId, 'templateId');
  const dir = assertInsideRoot(ctx.dataDir, 'firm-templates');
  if (!existsSync(dir)) return undefined;
  const filePath = assertInsideRoot(dir, safeId + '.json');
  if (!existsSync(filePath)) return undefined;
  return parseFirmTemplateFile(filePath);
}

/** Create a new client workpaper sheet from a built-in starter template or saved firm template. */
export function createSheetFromTemplate(ctx: SheetAccess, input: CreateFromTemplateInput): SheetRecord {
  const safeTemplateId = assertSafeSheetId(input.templateId, 'templateId');
  const starter = getStarterTemplate(safeTemplateId);
  const firm = starter === undefined ? loadFirmTemplate(ctx, safeTemplateId) : undefined;
  const tpl = starter ?? firm;
  if (tpl === undefined) fail('NOT_FOUND', 'Template "' + safeTemplateId + '" not found');
  const resolvedTitle = input.title !== undefined && input.title.trim() !== '' ? input.title.trim() : tpl.title;
  return createSheet(ctx, {
    clientId: input.clientId,
    title: resolvedTitle,
    periodEnd: input.periodEnd,
    ...(input.wpRef !== undefined ? { wpRef: input.wpRef } : {}),
    templateId: safeTemplateId,
    cells: tpl.cells,
    columns: tpl.columns,
    tieBindings: tpl.tieBindings,
    print: tpl.print,
  });
}
