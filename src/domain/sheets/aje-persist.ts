/**
 * Atomic persistence and audit logging for Custom Sheet AJE exports (spec 8, FM-024).
 */
import { createHash } from 'node:crypto';
import { assertInsideRoot, ensureSafeDir, writeJsonAtomic } from '../../core/index.ts';
import { appendAuditEntry } from '../audit.ts';
import { saveStore } from '../store.ts';
import { resolveSheetsDir } from './store-paths.ts';
import type { SovereignAccountingAje } from '../wip.ts';
import type { SheetAccess } from '../store.ts';

/** Write the AJE JSON under the client's exports folder and append a SHA-256 audit entry. */
export function persistSheetAjeExport(
  ctx: SheetAccess,
  safeClient: string,
  safeRef: string,
  result: { readonly aje: SovereignAccountingAje },
): { filePath: string; sha256: string } {
  const exportsDir = ensureSafeDir(assertInsideRoot(resolveSheetsDir(ctx.dataDir, safeClient), 'exports'));
  const filePath = assertInsideRoot(exportsDir, safeRef + '.aje.json');
  writeJsonAtomic(filePath, result.aje);
  const sha256 = createHash('sha256').update(JSON.stringify(result.aje, null, 2) + '\n', 'utf8').digest('hex');
  appendAuditEntry(ctx.store.auditLog, {
    seatId: ctx.seat.seatId,
    action: 'SHEET_AJE_EXPORTED',
    clientId: safeClient,
    sha256,
    detail: ('Exported AJE for ' + safeRef + ' (' + String(result.aje.lines.length) + ' lines, ' + result.aje.idempotencyKey + ')').slice(0, 400),
  });
  saveStore(ctx.dataDir, ctx.store);
  return { filePath, sha256 };
}
