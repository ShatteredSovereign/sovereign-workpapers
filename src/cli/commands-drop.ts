/**
 * CLI command handlers for Encrypted Client Document Drop and ACL-Gated Intake Routing.
 */
import {
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
  writeTextAtomic,
} from '../core/index.ts';
import {
  createDropRequest,
  loadStore,
  openDropEnvelope,
  routeIntakeFile,
  saveStore,
  sealDropEnvelope,
  type DropRequest,
  type SealedDropEnvelope,
} from '../domain/index.ts';
import type { SeatAclContext, WorkpapersRole } from '../module-contract/index.ts';

function requireFlag(flags: ReadonlyMap<string, string>, name: string): string {
  const v = flags.get(name);
  if (v === undefined || v.trim().length === 0) fail('INVALID_INPUT', `Missing required flag --${name}`);
  return v;
}

/** Create an expiring AES-256-GCM drop request. */
export function cmdDropCreate(flags: ReadonlyMap<string, string>): unknown {
  const request = createDropRequest({
    clientId: requireFlag(flags, 'client'),
    title: requireFlag(flags, 'title'),
    passcode: requireFlag(flags, 'passcode'),
    expiresAtUtc: requireFlag(flags, 'expires'),
  });
  const out = flags.get('out');
  if (out !== undefined) writeJsonAtomic(out, request);
  return request;
}

/** Seal a local file into an encrypted AES-256-GCM drop envelope with SHA-256 receipt. */
export function cmdDropSeal(flags: ReadonlyMap<string, string>): unknown {
  const reqRaw = parseJsonSafe(readBoundedUtf8(requireFlag(flags, 'request'))) as DropRequest;
  const filePath = requireFlag(flags, 'file');
  const payload = readBoundedUtf8(filePath);
  const fileName = flags.get('name') ?? filePath.split(/[\\/]/).pop() ?? 'document.txt';
  const envelope = sealDropEnvelope({
    request: reqRaw,
    fileName,
    payload,
    passcode: requireFlag(flags, 'passcode'),
  });
  const out = flags.get('out');
  if (out !== undefined) writeJsonAtomic(out, envelope);
  return envelope;
}

/** Open and verify a sealed AES-256-GCM drop envelope. */
export function cmdDropOpen(flags: ReadonlyMap<string, string>): unknown {
  const envRaw = parseJsonSafe(readBoundedUtf8(requireFlag(flags, 'envelope'))) as SealedDropEnvelope;
  const opened = openDropEnvelope({
    envelope: envRaw,
    passcode: requireFlag(flags, 'passcode'),
  });
  const out = flags.get('out');
  if (out !== undefined) writeTextAtomic(out, opened.plaintext.toString('utf8'));
  return {
    dropId: opened.dropId,
    clientId: opened.clientId,
    fileName: opened.fileName,
    plaintextSha256: opened.plaintextSha256,
    receiptSha256: opened.receiptSha256,
    bytes: opened.plaintext.length,
  };
}

function parseRole(raw: string | undefined): WorkpapersRole {
  if (raw === 'owner' || raw === 'partner' || raw === 'preparer' || raw === 'viewer') return raw;
  return 'preparer';
}

/** Route an incoming file through Client ACLs, sanitizer, dedupe, and hash-chained audit log. */
export function cmdIntakeRoute(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const store = loadStore(dataDir);
  const allowedRaw = requireFlag(flags, 'allowed-clients');
  const seat: SeatAclContext = {
    seatId: requireFlag(flags, 'seat'),
    role: parseRole(flags.get('role')),
    allowedClientIds: allowedRaw.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
  };
  const filePath = requireFlag(flags, 'file');
  const rawContent = readBoundedUtf8(filePath);
  const fileName = flags.get('name') ?? filePath.split(/[\\/]/).pop() ?? 'upload.txt';
  const outcome = routeIntakeFile({
    seat,
    targetClientId: requireFlag(flags, 'client'),
    fileName,
    rawContent,
    workspaceDir: dataDir,
    existingFiles: store.intakeFiles,
    auditLog: store.auditLog,
  });
  saveStore(dataDir, store);
  return outcome;
}
