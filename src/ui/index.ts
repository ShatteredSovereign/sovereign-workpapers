/**
 * Local Web UI barrel export.
 */
export { SOVEREIGN_PALETTE, WORKPAPERS_CSS, escapeHtml, renderSovereignCrownSvg } from './brand.ts';
export { assertLoopbackCsrf, isMutationMethod } from './csrf.ts';
export { renderWorkpapersDashboardHtml } from './render.ts';
export { escapeJsonForScript, renderSheetGridHtml } from './sheet-grid-page.ts';
export { renderSheetPrintHtml } from './sheet-print.ts';
export {
  startWorkpapersServer,
  type RunningWorkpapersServer,
  type WorkpapersServerOptions,
} from './server.ts';
export { EMBEDDED_LICENSE_PUBLIC_KEY, resolveLicensePublicKey } from '../support/license-public-key.ts';
export {
  activateLicenseKey, deactivateLicenseKey, getActiveLicenseStatus, type ActiveLicenseStatus,
} from '../support/license-store.ts';
export { loadLicensePublicKey, verifyLicenseEntitlement } from '../support/licensing.ts';
export { browserLaunchPlan, openLoopbackBrowser, type BrowserLaunchPlan, type BrowserSpawn } from './browser-open.ts';
export {
  DEFAULT_LOOPBACK_HOST,
  assertLoopbackHost,
  assertLoopbackOpenUrl,
  assertUiPort,
  isLoopbackHostHeader,
  loopbackUrl,
} from './loopback.ts';
