import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  classifyIntakeSubfolder,
  createDropRequest,
  listAuthorizedClients,
  openDropEnvelope,
  routeIntakeFile,
  sealDropEnvelope,
  verifyAuditChain,
  verifyDropPasscode,
  type AuditEntry,
  type FiledIntakeRecord,
} from '../src/index.ts';

describe('Encrypted Client Document Drop & ACL-Gated Global Intake Routing', () => {
  it('creates, seals, verifies SHA-256 receipt, and opens an AES-256-GCM drop envelope', () => {
    const nowMs = Date.parse('2026-12-26T12:00:00Z');
    const req = createDropRequest({
      clientId: 'client-gulf',
      title: '2026 Year-End Bank Statements',
      passcode: 'Sovereign#2026!',
      expiresAtUtc: '2026-12-31T23:59:59Z',
      nowUtc: '2026-12-26T12:00:00Z',
    });
    assert.equal(verifyDropPasscode(req, 'Sovereign#2026!'), true);
    assert.equal(verifyDropPasscode(req, 'WrongPasscode1'), false);

    const payload = 'Account,Balance\n1010,125000.00\n';
    const env = sealDropEnvelope({
      request: req,
      fileName: 'dec-bank-statement.csv',
      payload,
      passcode: 'Sovereign#2026!',
      nowMs,
    });
    assert.equal(env.receiptSha256.length, 64);

    const opened = openDropEnvelope({ envelope: env, passcode: 'Sovereign#2026!', nowMs: nowMs + 60_000 });
    assert.equal(opened.plaintext.toString('utf8'), payload);
    assert.equal(opened.receiptSha256, env.receiptSha256);
  });

  it('filters clients by ACL, classifies all subfolders, detects duplicates, and maintains hash-chained audit log', () => {
    assert.equal(classifyIntakeSubfolder('chase-bank-dec.pdf', 'checking'), 'Bank Statements');
    assert.equal(classifyIntakeSubfolder('form-1099-nec.pdf', 'irs'), 'Tax Docs');
    assert.equal(classifyIntakeSubfolder('q4-wip-schedule.csv', 'underbilling'), 'WIP');
    assert.equal(classifyIntakeSubfolder('well-jib-run.csv', 'copas severance'), 'Oil & Gas');
    assert.equal(classifyIntakeSubfolder('misc-memo.txt', 'general notes'), 'Workpapers');

    const seat = { seatId: 'prep-01', role: 'preparer' as const, allowedClientIds: ['c-alpha'] };
    const visible = listAuthorizedClients(seat, [
      { clientId: 'c-alpha', displayName: 'Alpha Construction' },
      { clientId: 'c-secret', displayName: 'Restricted Client' },
    ]);
    assert.deepEqual(visible.map((c) => c.clientId), ['c-alpha']);

    const dir = mkdtempSync(join(tmpdir(), 'swp-intake-'));
    try {
      const existing: FiledIntakeRecord[] = [];
      const auditLog: AuditEntry[] = [];
      const first = routeIntakeFile({
        seat,
        targetClientId: 'c-alpha',
        fileName: 'dec-bank-statement.txt',
        rawContent: 'Checking balance $50,000.00',
        workspaceDir: dir,
        existingFiles: existing,
        auditLog,
      });
      assert.equal(first.status, 'FILED');
      assert.equal(first.record.subfolder, 'Bank Statements');

      const dup = routeIntakeFile({
        seat,
        targetClientId: 'c-alpha',
        fileName: 'dec-bank-statement-copy.txt',
        rawContent: 'Checking balance $50,000.00',
        workspaceDir: dir,
        existingFiles: existing,
        auditLog,
      });
      assert.equal(dup.status, 'DUPLICATE_SKIPPED');
      assert.equal(auditLog.length, 2);
      assert.equal(verifyAuditChain(auditLog), true);
      assert.equal(auditLog[0]?.seatId, 'prep-01');
      assert.ok((auditLog[0]?.workstation.length ?? 0) > 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
