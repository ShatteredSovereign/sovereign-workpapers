# Changelog

All notable changes to `sovereign-workpapers` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Features
- Workpapers-only firms can add a client on the Custom Sheets tab, then create a sheet, enter a formula, and save or export it. Unrestricted owner and partner seats may add clients. Restricted staff still cannot see or grant themselves clients they were not assigned. Clients created in Sovereign Accounting continue to appear automatically.
- Client pickers and sheet headers show the client name only. Custom short IDs stay behind an optional disclosure. Tick-and-Tie can import a Trial Balance and reconcile a CSV, Excel, JSON, or PDF text schedule. Custom Sheets can import an Excel workbook for the selected client.
- `swp ui` honors `--seat` and `--role`. A partner with no `--allowed-clients` stays unrestricted and can add clients. A preparer, reviewer, or viewer with no `--allowed-clients` sees no clients and cannot add any. Unknown roles fail closed.
- Tick-and-Tie accepts a text-based PDF such as a bank statement, and Trial Balance import accepts an `.xlsx` workbook. Scanned image PDFs fail with a clear OCR message.
- `swp ui --all-clients` lets a reviewer or preparer see every client while keeping role limits and no Add client. `--all-clients` and `--allowed-clients` cannot be combined. `swp client-list --dir <dir> --json` returns client IDs and names, including clients discovered from Sovereign Accounting.
- Tick-and-tie results right-align schedule amounts, use thousands separators, and show plain results such as Tied and Missing from trial balance.
- Deterministic forensic GL cleanup, YoY analytical procedures, Client Questions (PBC), and CPA-gated proposed AJE engine (`swp forensic-scan`, `forensic-report`, `forensic-export-aje`) for sovereign-accounting, QuickBooks, Xero, and Excel GL/TB imports. Internal tie-out is exact `$0.00`; external prior-return drift within configurable rounding tolerance is tagged `ROUNDING_VARIANCE`.
- Loopback `GET /api/intake` and `GET|POST /api/clients/:clientId/trial-balance` for ACL-filtered intake listing and CSRF-protected Trial Balance import.
- Canonical `sovereign.entity-profile.v1` reader and additive writer for shared `entity-profile.json`, including schema/name/DBA/TIN/state/fiscal-year aliases, entityType normalization, 64 KiB fail-closed file safety, unknown-field preservation, and EIN/TIN `**-***XXXX` plus state-account `****XXXX` masking.
- Embedded Infinite Systems LLC production Ed25519 license public key with `--public-key-file` and `SOVEREIGN_LICENSE_PUBLIC_KEY` overrides, plus zero-config offline `swp license status|activate|deactivate` and a CSRF-protected loopback License & Updates panel.
- Shared `sovereign.entity-profile.v1` import (`entity-profile.json`) with fail-closed symlink, size, JSON, prototype-key, and schema checks; EIN/TIN values mask to `**-***XXXX` in CLI, UI, and error text. `swp profile import <path>` and `--entity-profile` on engagement setup fill client and engagement metadata, and the loopback UI can load the same file.
- Loopback UI launcher accepts `--host` (default `127.0.0.1`, loopback-only), `--port`, and `--open`/`--no-open`, and opens a validated loopback URL with `spawn`/`execFile` (`shell: false`, detached, unref) on Ubuntu, macOS, and Windows.
- Client-file YoY linking: optional `clientId` / `engagementId` tags on trial balances, custom sheets, tickmarks, review notes, and SUD schedules; deterministic `listClientEngagements` / `listClientYears`; idempotent `rolloverEngagementBinder` that carries client profile, lead-sheet mappings, permanent-file refs, stripped workpaper templates, and closed Retained Earnings opening balances without mutating the prior year.
- Strict cross-client isolation with exact `clientId` filtering, untagged legacy exclusion by default, dual-key repeat-rollover guards, and fail-closed `NOT_FOUND` archive export for unknown clients.
- SHA-256 `sovereign.workpapers.client-archive.v1` export with recursive PII/TIN/bank masking and `verifyClientWorkpapersArchive` integrity plus unmasked-PII checks.
- Offline `check-update` changelog delta and dismissible What's New state that refuses vault/secret paths. Zero background phone-home.

### Bug fixes
- Solo/local UI and CLI seats with no `--allowed-clients` restriction now see every workspace client, including Trial Balances imported into `clientBooks` and `clients/` directories. Explicit firm multi-seat ACLs remain fail-closed. The Tick-and-Tie tab auto-selects the first authorized client and renders Trial Balance rows plus Spec E lead sheets on load.
- Trial Balance import now accepts `sovereign-accounting` JSON envelopes (`sa trial-balance --json`, tax-handoff, `{ ok, data }`), native arrays, and standard or generic TB CSV in both the CLI (`client-tb`, `tick-tie --tb`, `engagement-create --tb`) and the loopback Tick-and-Tie importer, preserving exact integer cents.
- Intake Tray uploads refresh the routed-file list immediately from `GET /api/intake` (filename, detected type, timestamp, client, and filed path) without a manual reload.
- Wave 8 CPA audit: archive masking and verification now cover case-insensitive bank/TIN key variants (including numeric and array values) plus undashed/spaced SSN/EIN/TIN; nested records tagged with another `clientId` stay out of archive export and YoY rollover; create/rollover never copy Final FS RJE reclasses into `adjustedTrialBalance` when that TB is omitted.
- Wave 5c CPA audit: Spec E 13-section taxonomy (`A`–`E`, `AA`–`CC`, `EE`, `10`–`40`) with no numeric collisions; SUD clearly-trivial exclusion requires both Iron Curtain and Rollover below the threshold; year-end rollover uses Adjusted/Unadjusted TB only and never Final FS RJE reclasses; `null`/array explicit mappings fail closed with `UNMAPPED_ACCOUNTS` / `DUPLICATE_MAPPING`.
- Wave 4 CPA audit: Spec E `10`–`40` mappings no longer collide with the `10`–`70` binder index; unmapped `1999` and duplicate TB/mapping rows fail closed (`UNMAPPED_ACCOUNTS` / `DUPLICATE_MAPPING`); year-end rollover closes P&L into Retained Earnings from the Adjusted TB; clearly trivial SUD items are excluded from Iron Curtain and Rollover totals.
- Spec E CPA audit gaps: Preparer → Reviewer → Partner sign-off ordering (AU-C 230); canonical 13-section lead-sheet taxonomy with deterministic account-range mapping; fail-closed `UNMAPPED_ACCOUNTS` on lead-sheet and financial-statement assembly; SUD dual evaluation on both Iron Curtain and Rollover bases with materiality breach against both totals; year-end `rolloverEngagement` plus `engagement-create` / `engagement-rollover` CLI commands that lock the prior-year engagement.
- Fail-closed RFC-4180 CSV parsing (`CSV_MALFORMED` + 1-based line numbers) for tick-and-tie and all CSV/TSV import paths; unknown `swp` flags and non-finite numeric CLI/CSV inputs now exit non-zero.
- AU-C 230 sign-off integrity: cell edits invalidate preparer/reviewer sign-offs with a SHA-256 audit entry; reviewer sign-off requires a prior preparer sign-off, segregation of duties, and no open review notes.
- AU-C 450 Trial Balance guards (debits === credits in integer cents, unmapped-account detection), AJE/RJE/PJE Iron Curtain & Rollover summary, CPA lead-sheet codes `A`–`EE` / `10`–`40`, and bidirectional tie-out with `BROKEN_XREF` detection.

### Tax-law updates
- No tax-law pack changes in this unreleased window. Workpapers continues to consume integer-cent trial balances and AU-C 450 SUD evaluation without altering statutory tax tables.

## 0.2.0 - 2026-12-27

- Clean Alpha release. Includes the Wave 1-3 fresh-buyer fixes: imported clients show on the default local UI seat, and trial-balance imports accept accounting JSON envelopes and standard TB CSV.

## [0.1.0] - 2026-12-26

### Features
- **Construction WIP Engine** (`src/domain/wip.ts`): integer-cent percentage-of-completion (ASC 606 / IRC §460), anticipated loss-contract provision handling, Underbillings / Overbillings, multi-year rollforward, and `sovereign-accounting` AJE JSON generator.
- **Oil & Gas Producer & Working-Interest Schedules** (`src/domain/oil-gas.ts`): 8-decimal fixed-point DOI split validation (WI/NRI/RI/ORRI), LOS, JIB allocation by WI%, BBL/MCF production runs with Louisiana severance defaults, COPAS overhead, and IDC + Percentage vs. Cost Depletion comparison (15% statutory rate, 65%/100% taxable-income cap checks).
- **ERP-Agnostic Tick-and-Tie Reconciliation** (`src/domain/tick-and-tie.ts`): CSV/JSON/PDF-table ingestion with formula-injection neutralization and zero-LLM invisible-Unicode/prompt-injection sanitization, penny-exact tie-out badges (`TIED`, `VARIANCE`, `MISSING_TB_ACCOUNT`), configurable materiality threshold, and workpaper cross-references (`WP-WIP-01`, `WP-OG-01`, `WP-TT-01`).
- **Zero-SaaS Encrypted Client Document Drop** (`src/domain/encrypted-drop.ts`): expiring AES-256-GCM drops with `scrypt` key derivation, SHA-256 receipt proofs, and fail-closed expiry/passcode verification.
- **ACL-Gated Global Intake Routing** (`src/domain/intake-routing.ts`): drag-and-drop & global intake tray with Client ACL enforcement, SHA-256 duplicate detection, auto-classification, and SHA-256 hash-chained audit log (`seatId`, `workstation`, `sha256`, UTC ISO timestamp).
- **Standalone CLI (`swp`) & Flagship Loopback Web UI (`127.0.0.1`)**: Dark Obsidian + Crisp Paper-Light theme toggle, `tabular-nums`, 4-pointed Sovereign Crown SVG emblem, drag-and-drop intake tray, and replayable onboarding tutorial.
- **`sovereign.module.v1` (`sovereign.workpapers.v1`)** bolt-in contract for `sovereign-accounting`.
- Custom Workpaper Sheets Phase 3: zero-dependency guarded `.xlsx` import/export and balanced `sovereign.accounting.aje.v1` export.
- Zero-PII Support Info and offline Ed25519 license entitlement support.

### Bug fixes
- Initial public release; subsequent audit hardening is tracked under Unreleased until the next tagged version.

### Tax-law updates
- Louisiana severance defaults remain built-in baselines for oil and gas production runs.
