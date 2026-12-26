/**
 * Local Web UI barrel export.
 */
export { SOVEREIGN_PALETTE, WORKPAPERS_CSS, escapeHtml, renderSovereignCrownSvg } from './brand.ts';
export { renderWorkpapersDashboardHtml } from './render.ts';
export {
  startWorkpapersServer,
  type RunningWorkpapersServer,
  type WorkpapersServerOptions,
} from './server.ts';
