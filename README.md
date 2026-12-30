# sovereign-workpapers

Standalone local-first CPA workpapers engine with `sovereign.module.v1` (`sovereign.workpapers.v1`) bolt-in support for `sovereign-accounting`. **Zero runtime dependencies. Zero telemetry. Loopback-only (`127.0.0.1`). Built with Grok Build.**

## Capabilities
1. **Construction Job Costing & Percentage-of-Completion (WIP)** (`src/domain/wip.ts`):
   - Integer-cent ASC 606 / IRC §460 percentage-of-completion, approved change orders, **anticipated loss-contract immediate provision**, Underbillings (Current Asset) & Overbillings (Current Liability), multi-year rollforward, and balanced deterministic `sovereign.accounting.aje.v1` JSON export.
2. **Oil & Gas Producer & Working-Interest Schedules** (`src/domain/oil-gas.ts`):
   - Exact 8-decimal fixed-point Division of Interest (DOI) validation (WI sum == `1.00000000`, NRI + RI + ORRI == `1.00000000`), Lease Operating Statements (LOS), Joint Interest Billing (JIB) & COPAS overhead allocation by WI%, BBL/MCF production runs with Louisiana severance defaults (12.5% oil, configurable gas rate), and IDC + Percentage (15% statutory rate, 100% property & 65% overall taxable-income caps) vs. Cost Depletion comparison.
3. **ERP-Agnostic Tick-and-Tie Reconciliation** (`src/domain/tick-and-tie.ts`):
   - Ingests CSV, JSON, or pre-extracted PDF text tables from QuickBooks, Sage, Foundation, NetSuite, BOLO, Quorum, etc. with CSV formula-injection neutralization and zero-LLM invisible-Unicode / prompt-injection sanitization.
   - Penny-exact tie-out badges (`TIED`, `VARIANCE`, `MISSING_TB_ACCOUNT`), configurable materiality threshold, and workpaper cross-references (`WP-WIP-01`, `WP-OG-01`, `WP-TT-01`).
   - `swp client-tb` / `tick-tie --tb` / `engagement-create --tb` and the loopback Tick-and-Tie importer accept native TB arrays, `sovereign-accounting` JSON envelopes and tax-handoff, and standard TB CSV with exact integer cents.
4. **Zero-SaaS Encrypted Client Document Drop** (`src/domain/encrypted-drop.ts`):
   - Expiring AES-256-GCM authenticated drops using Node.js built-in `node:crypto` (`scrypt` key derivation, random salt/IV, auth tag, AAD binding), SHA-256 tamper-evident receipt proofs, and fail-closed expiry/passcode checks.
5. **ACL-Gated Global Intake Routing** (`src/domain/intake-routing.ts`):
   - Drag-and-drop & global intake tray strictly filtered by caller Client ACLs (unauthorized clients are invisible and rejected), zero-LLM sanitization, SHA-256 duplicate detection, auto-classification (`/Bank Statements`, `/Tax Docs`, `/WIP`, `/Oil & Gas`, `/Workpapers`), SHA-256 hash-chained audit log (`seatId`, `workstation`, `sha256`, UTC ISO timestamp), and immediate Intake Tray list refresh after upload.
6. **Standalone CLI (`swp`) & Flagship Loopback Web UI (`127.0.0.1`)**:
   - Dark Obsidian default + Crisp Paper-Light toggle, `tabular-nums`, 4-pointed Sovereign Crown emblem, drag-and-drop intake tray, and replayable onboarding tutorial.

> **Source-Available for public code audit, math verification, and non-commercial evaluation.** This repository is part of Sovereign Suite, which is commercial software, not a free MIT npm package. For production or commercial use, get the official Sovereign Suite desktop installer and a license at https://infinitesystems.org.

## Quick Start
```bash
git clone https://github.com/ShatteredSovereign/sovereign-workpapers.git
cd sovereign-workpapers
npm ci
npm run build
npm link   # puts the swp command on your PATH for local evaluation
swp init --dir ./.workpapers --firm "Your CPA Firm"
swp client-add --dir ./.workpapers --name "Client A"
swp client-list --dir ./.workpapers --json
swp client-tb --dir ./.workpapers --client client-a --tb ./trial-balance.json
swp ui --dir ./.workpapers --host 127.0.0.1 --port 0 --no-open
swp profile import ./entity-profile.json --dir ./.workpapers --seat owner --allowed-clients client-a --client client-a
swp ui --dir ./.workpapers --host 127.0.0.1 --port 0 --no-open --allowed-clients client-a,client-b
swp ui --dir ./.workpapers --seat prep-1 --role preparer --all-clients --port 0 --no-open
swp license status --dir ./.workpapers
swp license activate ./license.sov1 --dir ./.workpapers
swp check-update
swp check-update --from 0.1.0 --to 0.2.0
swp forensic-scan --input ./forensic-bundle.json --out ./forensic-scan.json
swp forensic-report --input ./forensic-bundle.json --gl ./gl.csv --tb ./tb.csv --prior-tb ./prior-tb.csv
swp forensic-export-aje --input ./forensic-scan.json --approved-ids aje-forensic-... --cpa-seat partner-1 --out ./approved-aje.json
swp feedback
```

7. **Custom Workpaper Sheets** (`src/domain/sheets/`): editable formula grids inside each client file with live `=TB()`/`=TIE()` links, 3-tier review, CSV and two-way `.xlsx` round-trip (guarded zero-dependency reader/writer), and balanced `sovereign.accounting.aje.v1` export from mapped lines. On a Workpapers-only install, an unrestricted owner or partner can add a client on the Custom Sheets tab (`POST /api/clients`, `swp client-add`). Restricted seats cannot add clients or grant themselves access. Clients created in Sovereign Accounting still appear automatically.
8. **Spec E CPA binder controls**: Preparer → Reviewer → Partner sign-off ordering, 13-section Spec E lead-sheet taxonomy (`A`–`E`, `AA`–`CC`, `EE`, `10`–`40`), fail-closed unmapped-account and duplicate-mapping assembly, dual Iron Curtain / Rollover SUD evaluation that excludes an item only when both bases are clearly trivial, and year-end engagement rollover from the Adjusted TB (never Final FS RJEs) with P&L closed into Retained Earnings (`swp engagement-rollover`).
9. **Client-file YoY binder**: optional `clientId` / `engagementId` tags, deterministic `listClientEngagements` / `listClientYears`, idempotent `rolloverEngagementBinder`, exact cross-client isolation, and masked SHA-256 `sovereign.workpapers.client-archive.v1` export.
10. **Shared entity profile**: fail-closed `sovereign.entity-profile.v1` reader/writer for client/engagement metadata, with EIN masked as `**-***XXXX` and state accounts masked as `****XXXX` in every CLI/UI status line.
11. **Offline license activation**: embedded Ed25519 verification, `swp license status|activate|deactivate`, and a loopback License & Updates panel. Zero phone-home.
12. **Forensic GL cleanup, YoY analytics, PBC, and proposed AJEs** (`src/domain/forensic/`):
    - ERP-agnostic scan of `sovereign-accounting`, QuickBooks, Xero, or Excel GL/TB JSON/CSV.
    - Fixed-asset and accum-dep rollforward with GL offset hunting; retained-earnings break detection; YoY analytical procedures and Client Questions (PBC); loan split, abnormal balance, owner-draw, and stale payroll detectors.
    - Internal ledger/AJE math ties to exact `$0.00`. External prior-return amounts use a configurable rounding tolerance (default `$1.00`) tagged `ROUNDING_VARIANCE`, with `CPA_EXCEPTION` only above tolerance.
    - Auto-drafted correcting AJEs start as `proposed` and export as `sovereign.accounting.aje.v1` only after CPA approval (`swp forensic-scan`, `forensic-report`, `forensic-export-aje`).

## Known Limits & Scope
- PDF ingestion accepts pre-extracted pipe-delimited text tables; binary OCR is intentionally out of scope to keep zero runtime dependencies.
- Encrypted drops operate locally as self-contained JSON envelopes; transport (email, portal, or USB) is chosen by the firm.
- Louisiana severance defaults are built-in baselines; always confirm current parish/state rates for statutory filings.

## Part of Infinite Systems
This repository is the public, source-available source for a desktop-first CPA workpapers module with **BYOK AI**. Clone and build it here, or use the pages below.

- [Desktop product page](https://infinitesystems.org/products/workpapers)
- [Live interactive browser sandbox](https://infinitesystems.org/demo/workpapers) (no signup required)
- [Full CPA workflow sandbox](https://infinitesystems.org/demo/cpa-workflow)
- [Scale x Module pricing](https://infinitesystems.org/pricing)
- [Companion open-source packages](https://infinitesystems.org/open-source)

## License

**Source-Available (Infinite Systems Commercial License)** — public and auditable for inspection and math verification; production/commercial use requires a Sovereign Suite license from https://infinitesystems.org.

Copyright (c) 2026 Infinite Systems, LLC. See [LICENSE](LICENSE).