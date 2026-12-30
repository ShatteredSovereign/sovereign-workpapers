# Architecture (`sovereign-workpapers`)

## Layer Boundaries
- `src/core/` — Pure primitives: integer-cent & 8-decimal fixed-point math (`money.ts`), zero-LLM sanitizer (`sanitize.ts`), RFC-4180 CSV + formula neutralization (`csv.ts`), validators (`validate.ts`), and hardened atomic filesystem helpers (`fs-atomic.ts`).
- `src/module-contract/` — `sovereign.module.v1` (`sovereign.workpapers.v1`) bolt-in manifest, non-destructive data directory resolver, and fail-closed RBAC + Client ACL gates.
- `src/domain/` — Cohesive CPA workpaper engines:
  - `wip.ts` — ASC 606 / IRC §460 percentage-of-completion, anticipated loss provision, multi-year rollforward, and `sovereign-accounting` AJE export.
  - `oil-gas.ts` — 8-decimal DOI split validator, production runs with Louisiana severance defaults, JIB/LOS + COPAS allocation, and IDC + Percentage vs. Cost Depletion.
  - `tick-and-tie.ts` — ERP-agnostic CSV/JSON/PDF-text ingestion and Trial Balance control account tie-out.
  - `tb-import.ts` — Fail-closed Trial Balance import for native arrays, `sovereign-accounting` JSON envelopes / tax-handoff, and TB CSV with exact integer cents.
  - `encrypted-drop.ts` — Zero-SaaS AES-256-GCM + `scrypt` expiring client drops with SHA-256 receipt proofs.
  - `intake-routing.ts` — ACL-gated global intake tray & drag-and-drop filing with SHA-256 deduplication and hash-chained audit log (`audit.ts`).
  - `engagement.ts` / `engagement-build.ts` / `engagement-close.ts` — Year-end engagement files, lock-on-rollover, Adjusted/Unadjusted-TB carry-forward (never Final FS RJEs), and P&L close into Retained Earnings.
  - `binder-rollover.ts` / `client-query.ts` / `client-scope.ts` — Idempotent client-file YoY binder rollover, deterministic year listing, and exact `clientId` isolation.
  - `client-archive.ts` / `pii-mask.ts` — SHA-256 `sovereign.workpapers.client-archive.v1` export with recursive PII masking and fail-closed verification.
  - `entity-profile.ts` — Fail-closed `sovereign.entity-profile.v1` reader/importer for shared client and engagement metadata.
  - `client-register.ts` — Workpapers-native client registration for unrestricted owner/partner seats; restricted ACLs stay fail-closed and Accounting clients remain discoverable.
  - `forensic/` — Deterministic forensic GL cleanup, FA/RE rollforwards, YoY analytical procedures, PBC Client Questions, loan/abnormal detectors, and CPA-gated proposed AJE export.
  - `sheets/lead-sheets.ts` / `sheets/lead-sheet-assembly.ts` — Spec E 13-section taxonomy (`A`–`E`, `AA`–`CC`, `EE`, `10`–`40`), deterministic account-range mapping, and fail-closed lead-sheet / financial-statement assembly.
- `src/ui/` — Loopback-only (`127.0.0.1` / `localhost` / `::1`) flagship Web UI with Dark Obsidian / Crisp Paper-Light toggle, `tabular-nums`, 4-pointed Sovereign Crown emblem, entity-profile import, Trial Balance JSON/CSV import, Intake Tray list refresh, and replayable onboarding tutorial.
- `src/cli/` — Standalone `swp` CLI entrypoint, `profile import`, loopback `ui --host/--port/--open`, user-initiated offline `check-update` changelog delta (`--online` only when requested), offline >90-day TTY build-age hint, and `feedback`.
