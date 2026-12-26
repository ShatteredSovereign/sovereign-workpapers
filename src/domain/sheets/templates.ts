/**
 * Firm Template export: strips client numeric values, notes, cached results, and review state (D3).
 */
import { fail, writeJsonAtomic } from '../../core/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  canPerformReviewAction,
} from '../../module-contract/index.ts';
import { appendAuditEntry } from '../audit.ts';
import { saveStore } from '../store.ts';
import { assertSafeSheetId } from './limits.ts';
import { loadSheet } from './store.ts';
import { resolveFirmTemplatePath, sha256Utf8 } from './store-paths.ts';
import type { FirmTemplate, SheetAccess, SheetCell } from './types.ts';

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
