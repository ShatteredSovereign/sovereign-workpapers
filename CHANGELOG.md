# Changelog

All notable changes to `sovereign-workpapers` are documented in this file.

## [0.1.0] - 2026-12-26
### Added
- **Construction WIP Engine** (`src/domain/wip.ts`): integer-cent percentage-of-completion (ASC 606 / IRC §460), anticipated loss-contract provision handling, Underbillings / Overbillings, multi-year rollforward, and `sovereign-accounting` AJE JSON generator.
- **Oil & Gas Producer & Working-Interest Schedules** (`src/domain/oil-gas.ts`): 8-decimal fixed-point DOI split validation (WI/NRI/RI/ORRI), LOS, JIB allocation by WI%, BBL/MCF production runs with Louisiana severance defaults, COPAS overhead, and IDC + Percentage vs. Cost Depletion comparison (15% statutory rate, 65%/100% taxable-income cap checks).
- **ERP-Agnostic Tick-and-Tie Reconciliation** (`src/domain/tick-and-tie.ts`): CSV/JSON/PDF-table ingestion with formula-injection neutralization and zero-LLM invisible-Unicode/prompt-injection sanitization, penny-exact tie-out badges (`TIED`, `VARIANCE`, `MISSING_TB_ACCOUNT`), configurable materiality threshold, and workpaper cross-references (`WP-WIP-01`, `WP-OG-01`, `WP-TT-01`).
- **Zero-SaaS Encrypted Client Document Drop** (`src/domain/encrypted-drop.ts`): expiring AES-256-GCM drops with `scrypt` key derivation, SHA-256 receipt proofs, and fail-closed expiry/passcode verification.
- **ACL-Gated Global Intake Routing** (`src/domain/intake-routing.ts`): drag-and-drop & global intake tray with Client ACL enforcement, SHA-256 duplicate detection, auto-classification, and SHA-256 hash-chained audit log (`seatId`, `workstation`, `sha256`, UTC ISO timestamp).
- **Standalone CLI (`swp`) & Flagship Loopback Web UI (`127.0.0.1`)**: Dark Obsidian + Crisp Paper-Light theme toggle, `tabular-nums`, 4-pointed Sovereign Crown SVG emblem, drag-and-drop intake tray, and replayable onboarding tutorial.
- **`sovereign.module.v1` (`sovereign.workpapers.v1`)** bolt-in contract for `sovereign-accounting`.
