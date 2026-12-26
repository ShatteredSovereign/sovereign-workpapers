# Changelog

All notable changes to `sovereign-workpapers` are documented in this file.

## Unreleased

- Wave 4 CPA audit: Spec E `10`–`40` mappings no longer collide with the `10`–`70` binder index; unmapped `1999` and duplicate TB/mapping rows fail closed (`UNMAPPED_ACCOUNTS` / `DUPLICATE_MAPPING`); year-end rollover closes P&L into Retained Earnings from the Adjusted TB; clearly trivial SUD items are excluded from Iron Curtain and Rollover totals.
- Spec E CPA audit gaps: Preparer → Reviewer → Partner sign-off ordering (AU-C 230); canonical 13-section lead-sheet taxonomy with deterministic account-range mapping; fail-closed `UNMAPPED_ACCOUNTS` on lead-sheet and financial-statement assembly; SUD dual evaluation on both Iron Curtain and Rollover bases with materiality breach against both totals; year-end `rolloverEngagement` plus `engagement-create` / `engagement-rollover` CLI commands that lock the prior-year engagement.
- Fail-closed RFC-4180 CSV parsing (`CSV_MALFORMED` + 1-based line numbers) for tick-and-tie and all CSV/TSV import paths; unknown `swp` flags and non-finite numeric CLI/CSV inputs now exit non-zero.
- AU-C 230 sign-off integrity: cell edits invalidate preparer/reviewer sign-offs with a SHA-256 audit entry; reviewer sign-off requires a prior preparer sign-off, segregation of duties, and no open review notes.
- AU-C 450 Trial Balance guards (debits === credits in integer cents, unmapped-account detection), AJE/RJE/PJE Iron Curtain & Rollover summary, CPA lead-sheet codes `A`–`EE` / `10`–`40`, and bidirectional tie-out with `BROKEN_XREF` detection.

- Custom Workpaper Sheets Phase 3: zero-dependency guarded `.xlsx` import (zip-bomb, zip-slip, XXE, encryption, ZIP64, and corruption guards) and `.xlsx` export with Excel formulas, cached values, and number/currency/percent formats; Sovereign-only functions (`TB`, `TB_NAME`, `WIP`, `OG`, `TIE`) export as computed values with the original formula kept in a cell comment. Balanced `sovereign.accounting.aje.v1` export from sheet AJE mappings with deterministic idempotency keys and audit logging. CLI `sheet-import-xlsx`, `sheet-export-xlsx`, `sheet-export-aje`; loopback binary upload, `.xlsx` download, and AJE endpoints; grid toolbar Import/Export `.xlsx` and Export AJE plus right-click "Map to AJE Line...".

- Zero-PII Support Info: `support-info [--json] [--license-file <path> --public-key-file <path>]` prints app, exact package version, short build SHA, tax/rules pack version, entitlement tier, license type, entitled-through date, and OS/arch/Node only. The local Web UI gains a collapsed **Support Info** panel with **Copy Support Info** and an `mailto:support@infinitesystems.org` link carrying only that header. No telemetry, no network calls.
- Offline Ed25519 license entitlement support (`src/support/licensing.ts`): verifies `SOV1.<payload>.<signature>` keys and reads `license_type`, `entitled_through`, and `snapshot_branch`; `isVersionEntitled(releaseDate, releaseSemver, entitlement)` allows releases dated on or before `entitled_through` plus critical patches on the same `major.minor` branch. The account email inside a signed key is never copied into Support Info.

## [0.1.0] - 2026-12-26
### Added
- **Construction WIP Engine** (`src/domain/wip.ts`): integer-cent percentage-of-completion (ASC 606 / IRC §460), anticipated loss-contract provision handling, Underbillings / Overbillings, multi-year rollforward, and `sovereign-accounting` AJE JSON generator.
- **Oil & Gas Producer & Working-Interest Schedules** (`src/domain/oil-gas.ts`): 8-decimal fixed-point DOI split validation (WI/NRI/RI/ORRI), LOS, JIB allocation by WI%, BBL/MCF production runs with Louisiana severance defaults, COPAS overhead, and IDC + Percentage vs. Cost Depletion comparison (15% statutory rate, 65%/100% taxable-income cap checks).
- **ERP-Agnostic Tick-and-Tie Reconciliation** (`src/domain/tick-and-tie.ts`): CSV/JSON/PDF-table ingestion with formula-injection neutralization and zero-LLM invisible-Unicode/prompt-injection sanitization, penny-exact tie-out badges (`TIED`, `VARIANCE`, `MISSING_TB_ACCOUNT`), configurable materiality threshold, and workpaper cross-references (`WP-WIP-01`, `WP-OG-01`, `WP-TT-01`).
- **Zero-SaaS Encrypted Client Document Drop** (`src/domain/encrypted-drop.ts`): expiring AES-256-GCM drops with `scrypt` key derivation, SHA-256 receipt proofs, and fail-closed expiry/passcode verification.
- **ACL-Gated Global Intake Routing** (`src/domain/intake-routing.ts`): drag-and-drop & global intake tray with Client ACL enforcement, SHA-256 duplicate detection, auto-classification, and SHA-256 hash-chained audit log (`seatId`, `workstation`, `sha256`, UTC ISO timestamp).
- **Standalone CLI (`swp`) & Flagship Loopback Web UI (`127.0.0.1`)**: Dark Obsidian + Crisp Paper-Light theme toggle, `tabular-nums`, 4-pointed Sovereign Crown SVG emblem, drag-and-drop intake tray, and replayable onboarding tutorial.
- **`sovereign.module.v1` (`sovereign.workpapers.v1`)** bolt-in contract for `sovereign-accounting`.
