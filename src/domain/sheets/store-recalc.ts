/**
 * ACL-gated workbook recalc and shared sheet access checks.
 */
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  type WorkpapersAction,
} from '../../module-contract/index.ts';
import { getClientBooks } from '../store.ts';
import { evaluateWorkbook } from './formula/graph.ts';
import { buildSheetDataContext } from './formula/sovereign-tb.ts';
import { assertSafeSheetId, assertWpRef } from './limits.ts';
import { loadSheetIndex, readSheetFromDisk, resolveSheetFilePath, resolveSheetsDir } from './store-paths.ts';
import { fail } from '../../core/index.ts';
import type { SheetAccess } from '../store.ts';
import type { EvaluatedWorkbook } from './types.ts';

/** Enforce RBAC + Client ACL and return the sanitized client id. */
export function gateAccess(ctx: SheetAccess, clientId: string, action: WorkpapersAction): string {
  assertWorkpapersActionAllowed(ctx.seat.role, action);
  const safeClient = assertSafeSheetId(clientId, 'clientId');
  assertClientAclAllowed(ctx.seat, safeClient);
  return safeClient;
}

/** Recalculate a client's workbook deterministically using only that client's ClientBooks (D1). */
export function recalcWorkbook(
  ctx: SheetAccess,
  clientId: string,
  wpRef: string,
  timeBudgetMs?: number,
): EvaluatedWorkbook {
  const safeClient = gateAccess(ctx, clientId, 'view_workpapers');
  const safeRef = assertWpRef(wpRef);
  const entries = loadSheetIndex(resolveSheetsDir(ctx.dataDir, safeClient));
  if (!entries.some((e) => e.wpRef === safeRef)) fail('SHEET_NOT_FOUND', 'Custom sheet not found');
  const sheets = entries.map((e) => readSheetFromDisk(resolveSheetFilePath(ctx.dataDir, safeClient, e.wpRef)).sheet);
  return evaluateWorkbook(sheets, safeRef, buildSheetDataContext(getClientBooks(ctx.store, safeClient)), timeBudgetMs);
}
