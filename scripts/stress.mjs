import assert from 'node:assert/strict';
import {
  computeDepletionSchedule,
  computeJibAndLos,
  computeProductionRun,
  computeWipSchedule,
  createDropRequest,
  generateWipAdjustingEntries,
  openDropEnvelope,
  parseFixed8,
  reconcileTickAndTie,
  sealDropEnvelope,
  validateDoiDeck,
} from '../dist/index.js';

const t0 = performance.now();

// 1. 500 Construction WIP jobs (including loss contracts)
const tWip0 = performance.now();
const wipJobs = Array.from({ length: 500 }, (_, i) => ({
  jobId: `JOB-${i + 1}`,
  jobName: `Project ${i + 1}`,
  baseContractCents: 100_000_00 + i * 50_000,
  approvedChangeOrdersCents: (i % 5) * 10_000_00,
  costsIncurredToDateCents: 50_000_00 + (i % 7) * 5_000_00,
  estimatedCostToCompleteCents: i % 10 === 0 ? 90_000_00 : 30_000_00,
  billingsToDateCents: 45_000_00 + (i % 4) * 10_000_00,
}));
const wipSummary = computeWipSchedule('2026-12-31', wipJobs);
const wipAje = generateWipAdjustingEntries(wipSummary);
assert.equal(wipSummary.jobs.length, 500);
assert.equal(wipAje.totalDebitCents, wipAje.totalCreditCents);
const wipMs = performance.now() - tWip0;

// 2. 500 Oil & Gas wells (DOI + Production Run + JIB/LOS + Depletion)
const tOg0 = performance.now();
const owners = [
  { ownerId: 'OP-1', ownerName: 'Operator', interestType: 'WI', wiFixed8: parseFixed8('0.65000000'), nriFixed8: parseFixed8('0.48750000') },
  { ownerId: 'WI-2', ownerName: 'Partner', interestType: 'WI', wiFixed8: parseFixed8('0.35000000'), nriFixed8: parseFixed8('0.26250000') },
  { ownerId: 'RI-1', ownerName: 'Royalty', interestType: 'RI', wiFixed8: 0, nriFixed8: parseFixed8('0.25000000') },
];
for (let i = 0; i < 500; i++) {
  const deck = validateDoiDeck(`WELL-${i + 1}`, `Bayou Well #${i + 1}`, owners);
  computeProductionRun(deck, { period: '2026-12', oilBbl: 250 + i, oilPriceCentsPerBbl: 7_200, gasMcf: 1_000, gasPriceCentsPerMcf: 310 });
  computeJibAndLos(deck, { period: '2026-12', leaseOperatingExpenseCents: 450_000, copasOverheadCents: 65_000, workoverExpenseCents: 120_000 });
  computeDepletionSchedule({
    propertyId: `PROP-${i + 1}`,
    grossIncomeFromPropertyCents: 2_000_000,
    propertyNetTaxableIncomeCents: 800_000,
    taxpayerOverallTaxableIncomeCents: 600_000,
    adjustedDepletableBasisCents: 1_500_000,
    unitsProduced: 250,
    estimatedRecoverableUnits: 10_000,
    idcIncurredCents: 500_000,
  });
}
const ogMs = performance.now() - tOg0;

// 3. 1,000 Tick-and-Tie rows across 100 Trial Balance accounts
const tTt0 = performance.now();
const subRows = Array.from({ length: 1_000 }, (_, i) => ({
  accountCode: String(1000 + (i % 100)),
  description: `Sub-schedule line ${i + 1}`,
  amountCents: 10_000,
  sourceErp: 'Foundation',
  category: i % 2 === 0 ? 'WIP' : 'OIL_GAS',
}));
const tbAccounts = [
  ...Array.from({ length: 100 }, (_, i) => ({
    accountCode: String(1000 + i),
    accountName: `Control Account ${1000 + i}`,
    balanceCents: 100_000,
  })),
  { accountCode: '3000', accountName: 'Equity', balanceCents: -10_000_000 },
];
const ttSummary = reconcileTickAndTie(subRows, tbAccounts, 100);
assert.equal(ttSummary.tiedCount, 100);
const ttMs = performance.now() - tTt0;

// 4. 100 Encrypted Drop seal/open cycles (AES-256-GCM + scrypt)
const tDrop0 = performance.now();
const nowMs = Date.parse('2026-12-26T12:00:00Z');
const req = createDropRequest({
  clientId: 'client-stress',
  title: 'Stress Drop',
  passcode: 'StressPass#2026',
  expiresAtUtc: '2026-12-31T23:59:59Z',
  nowUtc: '2026-12-26T12:00:00Z',
});
for (let i = 0; i < 100; i++) {
  const env = sealDropEnvelope({
    request: req,
    fileName: `doc-${i}.csv`,
    payload: `row,${i},12345.67\n`,
    passcode: 'StressPass#2026',
    nowMs,
  });
  const opened = openDropEnvelope({ envelope: env, passcode: 'StressPass#2026', nowMs: nowMs + 1000 });
  assert.equal(opened.plaintextSha256, env.plaintextSha256);
}
const dropMs = performance.now() - tDrop0;

const totalMs = performance.now() - t0;
const heapMb = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2));
console.log(JSON.stringify({
  wip500Ms: Number(wipMs.toFixed(2)),
  oilGas500Ms: Number(ogMs.toFixed(2)),
  tickTie1000Ms: Number(ttMs.toFixed(2)),
  encryptedDrop100Ms: Number(dropMs.toFixed(2)),
  totalMs: Number(totalMs.toFixed(2)),
  heapUsedMb: heapMb,
}, null, 2));
