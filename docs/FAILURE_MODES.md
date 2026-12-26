# Failure-Mode Registry (`sovereign-workpapers`)

Synced with the Sovereign 31-entry Failure-Mode Registry (`FM-001`–`FM-031`). Every edge case caught during design, testing, and hostile review is recorded with a deterministic check or regression test.

| ID | Failure Class | Invariant Enforced in `sovereign-workpapers` | Verification |
| --- | --- | --- | --- |
| FM-001 / FM-006 | Fail-closed I/O & atomic state | `readBoundedUtf8` rejects oversized/non-regular files; `writeTextAtomic`/`writeJsonAtomic` use temp + `fsyncSync` + `renameSync`. | `test/core-and-contract.test.ts` |
| FM-008 / FM-031 | Path traversal & cross-platform symlinks | `assertInsideRoot` enforces `realpathSync` containment; `readBoundedUtf8` pairs `lstatSync().isSymbolicLink()` with `O_NOFOLLOW` + `fstatSync()`. | `test/core-and-contract.test.ts` |
| FM-012 / FM-019 | Invisible Unicode & prompt injection | `sanitizeUntrustedText` strips bidi/zero-width/control chars and neutralizes prompt-injection directives deterministically with zero LLM calls before ingestion or filing. | `test/adversarial-and-redteam.test.ts` |
| FM-014 / FM-026 | Prototype pollution & untrusted key lookup | `parseJsonSafe` rejects `__proto__`, `constructor`, `prototype`; TB reconciliation & CLI dispatch use `ReadonlyMap`. | `test/core-and-contract.test.ts` |
| FM-016 | CSV formula injection | `neutralizeCsvCell` prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` (including after leading whitespace) with `'`. | `test/adversarial-and-redteam.test.ts` |
| FM-018 / FM-023 / FM-024 | Integer money, penny tie-outs & idempotency | Strict integer cents + 8-decimal `FIXED8_SCALE` (`1e8`) with `BigInt` half-away rounding, exact penny remainder allocation, and deterministic AJE idempotency keys. | `test/wip.test.ts`, `test/oil-gas.test.ts` |
| FM-029 | Numeric cap/threshold NaN/Infinity guard | All money, decimal, materiality, and expiry inputs fail closed on `NaN`, `Infinity`, or negative values. | `test/core-and-contract.test.ts` |
| WP-ADV-01 | ASC 606 / IRC §460 anticipated loss contracts | Loss contracts immediately accrue 100% of anticipated loss via `anticipatedLossProvisionCents` and balanced AJE accounts `5090`/`2260`. | `test/wip.test.ts` |
| WP-ADV-02 | DOI decimal split tampering | `validateDoiDeck` fails closed with `DOI_SUM_MISMATCH` if WI or NRI+RI+ORRI deviates from `1.00000000` by even `0.00000001`. | `test/adversarial-and-redteam.test.ts` |
| WP-ADV-03 | Client ACL snooping & unauthorized intake routing | `listAuthorizedClients` hides unauthorized clients completely; `routeIntakeFile` and `POST /api/intake/route` fail closed with `ACL_DENIED` (HTTP 403). | `test/adversarial-and-redteam.test.ts`, `test/cli-and-ui.test.ts` |
| WP-ADV-04 | Expired or tampered AES-256-GCM drops | `sealDropEnvelope` and `openDropEnvelope` fail closed on expiry (`DROP_EXPIRED`), passcode mismatch (`DROP_AUTH_FAILED`), and receipt/ciphertext tampering (`DROP_TAMPERED`). | `test/adversarial-and-redteam.test.ts` |
| WP-ADV-05 | Error-formatter masking domain error code | `formatFixed8` previously called `assertFixed8` (capped at `1.00000000`), causing `DOI_SUM_MISMATCH` for sums `> 1.00000000` to throw `INVALID_DECIMAL`. Fixed to accept any non-negative safe integer for formatting while `assertFixed8` still guards individual interests. | `test/adversarial-and-redteam.test.ts` |
