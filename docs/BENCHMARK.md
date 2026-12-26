# Reproducible Stress Benchmark (`sovereign-workpapers` v0.1.0)

Run locally via `npm run build && npm run benchmark` (or `npm run stress`).

## Workload & Results (Node.js v24.24.0, Linux x64)
| Benchmark Workload | Volume | Elapsed (ms) | Notes |
| --- | --- | ---: | --- |
| Construction WIP (ASC 606 / IRC §460) + AJE | 500 jobs (50 loss contracts) | 5.93 | Balanced AJE verified |
| Oil & Gas (DOI + Production + JIB/LOS + Depletion) | 500 wells | 15.50 | Exact penny tie-out on every well |
| ERP-Agnostic Tick-and-Tie Reconciliation | 1,000 rows × 100 TB accounts | 7.91 | 100% TIED via `ReadonlyMap` |
| Encrypted Client Drop (AES-256-GCM + scrypt N=16384) | 100 seal + open cycles | 9,347.33 | ~93 ms per seal+open (3× scrypt KDF per cycle) |
| **Total / Heap Used** | **2,100 ops** | **9,376.68** | **10.40 MB heap used** |
