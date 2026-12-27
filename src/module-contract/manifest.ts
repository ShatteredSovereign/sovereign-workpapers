/**
 * sovereign.module.v1 manifest and non-destructive storage path resolver.
 */
import { dirname } from 'node:path';
import { assertInsideRoot, assertSafeId, ensureSafeDir } from '../core/index.ts';
import {
  SOVEREIGN_MODULE_CONTRACT,
  WORKPAPERS_CONTRACT_TAG,
  type ModuleManifest,
  type SuiteContextState,
} from './types.ts';

/** Canonical module manifest exported for sovereign-accounting bolt-in discovery. */
export const WORKPAPERS_MANIFEST: ModuleManifest = {
  contract: SOVEREIGN_MODULE_CONTRACT,
  moduleContractTag: WORKPAPERS_CONTRACT_TAG,
  id: 'workpapers',
  name: 'Workpapers (WIP, Oil & Gas, Tick-and-Tie, Encrypted Drop)',
  version: '0.2.0',
  description:
    'Standalone & bolt-in construction WIP (ASC 606 / IRC §460), oil & gas DOI/LOS/JIB/depletion, ERP-agnostic tick-and-tie, AES-256-GCM client drops, and ACL-gated intake routing.',
  required: false,
  defaultEnabled: true,
  navRoutes: [
    '/workpapers',
    '/workpapers/wip',
    '/workpapers/oil-gas',
    '/workpapers/tick-tie',
    '/workpapers/drops',
    '/workpapers/intake',
  ],
  dataTables: ['wp_wip_jobs', 'wp_oil_gas', 'wp_tick_tie', 'wp_drops', 'wp_intake_audit'],
};

function trimmedOrNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolve the non-destructive module data directory ('workpapers/') for standalone or bolted-in mode.
 */
export function resolveModuleDataDir(
  baseDir: string,
  context?: Pick<SuiteContextState, 'activeCompanyId' | 'activeBooksPath'>,
): string {
  const booksPath = trimmedOrNull(context?.activeBooksPath);
  if (booksPath !== null) {
    const booksParent = ensureSafeDir(dirname(booksPath));
    return ensureSafeDir(assertInsideRoot(booksParent, 'workpapers'));
  }
  const safeBase = ensureSafeDir(baseDir);
  const companyId = trimmedOrNull(context?.activeCompanyId);
  if (companyId !== null) {
    const cid = assertSafeId(companyId, 'activeCompanyId');
    return ensureSafeDir(assertInsideRoot(safeBase, `${cid}/workpapers`));
  }
  return ensureSafeDir(assertInsideRoot(safeBase, 'workpapers'));
}
