/**
 * Loopback GET handler for the Custom Sheet grid page and print view.
 */
import type { ServerResponse } from 'node:http';
import { loadSheet, recalcWorkbook } from '../domain/sheets/index.ts';
import type { SeatAclContext } from '../module-contract/index.ts';
import { resolveClientDisplayName } from './client-register-panel.ts';
import { buildSheetAccess, buildSheetPayload, sendTextResponse } from './sheet-api-helpers.ts';
import { renderSheetGridHtml } from './sheet-grid-page.ts';
import { renderSheetPrintHtml } from './sheet-print.ts';

interface PageRouteContext {
  readonly dataDir: string;
  readonly seat: SeatAclContext;
}

const HTTP_OK = 200;

/** Serve the grid page or print view for /sheets/:clientId/:wpRef. */
export function handleUiPageGet(res: ServerResponse, rctx: PageRouteContext, match: RegExpExecArray): boolean {
  const clientId = decodeURIComponent(match[1] ?? '');
  const wpRef = decodeURIComponent(match[2] ?? '');
  const isPrint = match[3] === '/print';
  const ctx = buildSheetAccess(rctx.dataDir, rctx.seat);
  const clientDisplayName = resolveClientDisplayName(ctx.store, rctx.dataDir, clientId);
  if (isPrint) {
    const loaded = loadSheet(ctx, clientId, wpRef);
    const evaluated = recalcWorkbook(ctx, clientId, wpRef);
    const html = renderSheetPrintHtml(loaded.sheet, evaluated, {
      firmName: ctx.store.firmName,
      sha256: loaded.sha256,
      clientDisplayName,
    });
    sendTextResponse(res, HTTP_OK, html, { 'Content-Type': 'text/html; charset=utf-8' });
    return true;
  }
  const payload = buildSheetPayload(ctx, clientId, wpRef);
  sendTextResponse(res, HTTP_OK, renderSheetGridHtml(payload, ctx.store.firmName, clientDisplayName), { 'Content-Type': 'text/html; charset=utf-8' });
  return true;
}

