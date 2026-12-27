/**
 * ACL-Gated Global Intake Tray & Drag-and-Drop Filing.
 * Enforces fail-closed Client ACL visibility & routing, zero-LLM invisible-Unicode/prompt-injection
 * sanitization, SHA-256 duplicate detection, deterministic subfolder classification, and hash-chained audit logging.
 */
import { createHash } from 'node:crypto';
import {
  assertInsideRoot,
  assertNonEmptyText,
  assertSafeId,
  ensureSafeDir,
  sanitizeUntrustedText,
  writeTextAtomic,
} from '../core/index.ts';
import {
  assertClientAclAllowed,
  assertWorkpapersActionAllowed,
  canAccessClient,
  type SeatAclContext,
} from '../module-contract/index.ts';
import { appendAuditEntry, type AuditEntry } from './audit.ts';

/** Canonical destination subfolders for routed client documents. */
export type IntakeSubfolder =
  | 'Bank Statements'
  | 'Tax Docs'
  | 'WIP'
  | 'Oil & Gas'
  | 'Workpapers';

/** Registered client record visible only to ACL-authorized seats. */
export interface ClientRecord {
  readonly clientId: string;
  readonly displayName: string;
  readonly entityProfile?: import('./entity-profile-validate.ts').EntityProfile;
}

/** Filed intake record tracked for SHA-256 duplicate detection. */
export interface FiledIntakeRecord {
  readonly clientId: string;
  readonly subfolder: IntakeSubfolder;
  readonly fileName: string;
  readonly relativePath: string;
  readonly sha256: string;
  readonly routedBySeatId: string;
  readonly routedAtUtc: string;
  readonly injectionFlags: readonly string[];
}

/** Input payload for routing an incoming file from active client or global intake tray. */
export interface IntakeRouteInput {
  readonly seat: SeatAclContext;
  readonly targetClientId: string;
  readonly fileName: string;
  readonly rawContent: string;
  readonly workspaceDir: string;
  readonly existingFiles: FiledIntakeRecord[];
  readonly auditLog: AuditEntry[];
  readonly nowUtc?: string;
}

/** Outcome of routing a dropped file. */
export interface IntakeRouteOutcome {
  readonly status: 'FILED' | 'DUPLICATE_SKIPPED';
  readonly record: FiledIntakeRecord;
  readonly strippedInvisibleCount: number;
  readonly injectionFlags: readonly string[];
  readonly auditEntry: AuditEntry;
}

const CLASSIFY_SCAN_BYTES = 512;
const MAX_INTAKE_FILENAME_LEN = 128;
const CLASSIFICATION_RULES: readonly (readonly [IntakeSubfolder, readonly string[]])[] = [
  ['Bank Statements', ['bank', 'statement', 'checking', 'savings', 'reconciliation', 'routing']],
  ['Tax Docs', ['1099', 'w-2', 'w2', '1040', '1120', '1065', 'k-1', 'k1', '8879', 'tax', 'irs']],
  ['WIP', ['wip', 'percentage-of-completion', 'underbilling', 'overbilling', 'change order', 'job cost']],
  ['Oil & Gas', ['doi', 'jib', 'los', 'copas', 'severance', 'depletion', 'bbl', 'mcf', 'working interest', 'well']],
];

/** Filter destination client picker strictly by caller seat Client ACLs (unauthorized clients are invisible). */
export function listAuthorizedClients(
  seat: SeatAclContext,
  allClients: readonly ClientRecord[],
): readonly ClientRecord[] {
  return allClients.filter((c) => canAccessClient(seat, c.clientId));
}

/** Deterministically classify an incoming file into its canonical workpaper subfolder. */
export function classifyIntakeSubfolder(fileName: string, sanitizedContent: string): IntakeSubfolder {
  const haystack = `${fileName} ${sanitizedContent.slice(0, CLASSIFY_SCAN_BYTES)}`.toLowerCase();
  for (const [folder, keywords] of CLASSIFICATION_RULES) {
    if (keywords.some((kw) => haystack.includes(kw))) return folder;
  }
  return 'Workpapers';
}

function sanitizeFileName(raw: string): string {
  const cleaned = assertNonEmptyText(raw, 'fileName', MAX_INTAKE_FILENAME_LEN).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (cleaned.includes('..') || cleaned.startsWith('.')) {
    return `doc_${cleaned.replaceAll('.', '_')}`;
  }
  return cleaned;
}

/** Route an incoming file with RBAC + Client ACL enforcement, zero-LLM sanitization, dedupe, and audit chain. */
function handleDuplicate(
  input: IntakeRouteInput,
  existing: FiledIntakeRecord,
  meta: { safeName: string; sha256: string; nowUtc: string; stripped: number; flags: readonly string[] },
): IntakeRouteOutcome {
  const auditEntry = appendAuditEntry(input.auditLog, {
    seatId: input.seat.seatId,
    action: 'INTAKE_DUPLICATE',
    clientId: existing.clientId,
    sha256: meta.sha256,
    detail: `Duplicate skipped: ${meta.safeName} matches ${existing.relativePath}`,
    timestampUtc: meta.nowUtc,
  });
  return {
    status: 'DUPLICATE_SKIPPED',
    record: existing,
    strippedInvisibleCount: meta.stripped,
    injectionFlags: meta.flags,
    auditEntry,
  };
}

/** Route an incoming file with RBAC + Client ACL enforcement, zero-LLM sanitization, dedupe, and audit chain. */
export function routeIntakeFile(input: IntakeRouteInput): IntakeRouteOutcome {
  assertWorkpapersActionAllowed(input.seat.role, 'route_intake');
  const clientId = assertSafeId(input.targetClientId, 'targetClientId');
  assertClientAclAllowed(input.seat, clientId);
  const report = sanitizeUntrustedText(input.rawContent, true);
  const safeName = sanitizeFileName(input.fileName);
  const sha256 = createHash('sha256').update(report.sanitized, 'utf8').digest('hex');
  const nowUtc = input.nowUtc ?? new Date().toISOString();
  const existing = input.existingFiles.find((f) => f.clientId === clientId && f.sha256 === sha256);
  if (existing !== undefined) {
    return handleDuplicate(input, existing, {
      safeName,
      sha256,
      nowUtc,
      stripped: report.strippedInvisibleCount,
      flags: report.injectionFlags,
    });
  }
  const subfolder = classifyIntakeSubfolder(safeName, report.sanitized);
  const relativePath = `clients/${clientId}/${subfolder}/${safeName}`;
  writeTextAtomic(assertInsideRoot(ensureSafeDir(input.workspaceDir), relativePath), report.sanitized);
  const record: FiledIntakeRecord = {
    clientId,
    subfolder,
    fileName: safeName,
    relativePath,
    sha256,
    routedBySeatId: input.seat.seatId,
    routedAtUtc: nowUtc,
    injectionFlags: report.injectionFlags,
  };
  input.existingFiles.push(record);
  const auditEntry = appendAuditEntry(input.auditLog, {
    seatId: input.seat.seatId,
    action: 'INTAKE_FILED',
    clientId,
    sha256,
    detail: `Filed ${safeName} -> /${subfolder} (stripped=${report.strippedInvisibleCount}, flags=${report.injectionFlags.length})`,
    timestampUtc: nowUtc,
  });
  return { status: 'FILED', record, strippedInvisibleCount: report.strippedInvisibleCount, injectionFlags: report.injectionFlags, auditEntry };
}
