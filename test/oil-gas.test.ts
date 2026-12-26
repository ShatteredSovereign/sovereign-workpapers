import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDepletionSchedule,
  computeJibAndLos,
  computeProductionRun,
  parseFixed8,
  sumCents,
  validateDoiDeck,
} from '../src/index.ts';

describe('Oil & Gas Producer & Working-Interest Schedules', () => {
  const sampleOwners = [
    { ownerId: 'OP-1', ownerName: 'Bayou Operating LLC', interestType: 'WI' as const, wiFixed8: parseFixed8('0.60000000'), nriFixed8: parseFixed8('0.45000000') },
    { ownerId: 'WI-2', ownerName: 'Calcasieu Partners LP', interestType: 'WI' as const, wiFixed8: parseFixed8('0.40000000'), nriFixed8: parseFixed8('0.30000000') },
    { ownerId: 'RI-1', ownerName: 'Landowner Minerals Trust', interestType: 'RI' as const, wiFixed8: 0, nriFixed8: parseFixed8('0.20000000') },
    { ownerId: 'ORRI-1', ownerName: 'Geologist Override LLC', interestType: 'ORRI' as const, wiFixed8: 0, nriFixed8: parseFixed8('0.05000000') },
  ];

  it('validates DOI deck and reconciles production run & Louisiana severance to the exact penny', () => {
    const deck = validateDoiDeck('WELL-LA-01', 'Cameron Parish #1', sampleOwners);
    const run = computeProductionRun(deck, {
      period: '2026-12',
      oilBbl: 1_000,
      oilPriceCentsPerBbl: 7_500,
      gasMcf: 5_000,
      gasPriceCentsPerMcf: 325,
    });

    assert.equal(run.grossOilRevenueCents, 7_500_000);
    assert.equal(run.grossGasRevenueCents, 1_625_000);
    assert.equal(run.oilSeveranceTaxCents, 937_500); // 12.5% LA default
    assert.equal(run.gasSeveranceTaxCents, 80_000);   // 16 cents/MCF LA default
    assert.equal(sumCents(run.ownerShares.map((s) => s.grossShareCents)), run.totalGrossRevenueCents);
    assert.equal(sumCents(run.ownerShares.map((s) => s.severanceShareCents)), run.totalSeveranceTaxCents);
    assert.equal(sumCents(run.ownerShares.map((s) => s.netRevenueCents)), run.totalNetRevenueCents);
  });

  it('allocates LOS, COPAS overhead, and workover JIB by exact WI% with penny tie-out', () => {
    const deck = validateDoiDeck('WELL-LA-01', 'Cameron Parish #1', sampleOwners);
    const jib = computeJibAndLos(deck, {
      period: '2026-12',
      leaseOperatingExpenseCents: 1_234_567,
      copasOverheadCents: 85_001,
      workoverExpenseCents: 333_333,
    });

    assert.equal(jib.ownerShares.length, 2); // RI/ORRI do not pay JIB
    assert.equal(sumCents(jib.ownerShares.map((s) => s.loeShareCents)), jib.totalLoeCents);
    assert.equal(sumCents(jib.ownerShares.map((s) => s.copasShareCents)), jib.totalCopasCents);
    assert.equal(sumCents(jib.ownerShares.map((s) => s.totalJibCents)), jib.totalJibCents);
  });

  it('computes IDC and Percentage (15%, 100%/65% caps) vs Cost Depletion comparison', () => {
    const pctWins = computeDepletionSchedule({
      propertyId: 'PROP-1',
      grossIncomeFromPropertyCents: 100_000_00,
      propertyNetTaxableIncomeCents: 40_000_00,
      taxpayerOverallTaxableIncomeCents: 20_000_00, // 65% cap = 13,000
      adjustedDepletableBasisCents: 50_000_00,
      unitsProduced: 1_000,
      estimatedRecoverableUnits: 10_000, // Cost depletion = 5,000
      idcIncurredCents: 25_000_00,
    });

    assert.equal(pctWins.costDepletionCents, 5_000_00);
    assert.equal(pctWins.tentativePercentageDepletionCents, 15_000_00);
    assert.equal(pctWins.overall65PctCapCents, 13_000_00);
    assert.equal(pctWins.allowablePercentageDepletionCents, 13_000_00);
    assert.equal(pctWins.percentageCarryforwardCents, 2_000_00);
    assert.equal(pctWins.selectedMethod, 'PERCENTAGE');
    assert.equal(pctWins.allowableDepletionCents, 13_000_00);

    const costWins = computeDepletionSchedule({
      propertyId: 'PROP-2',
      grossIncomeFromPropertyCents: 10_000_00,
      propertyNetTaxableIncomeCents: 1_000_00,
      taxpayerOverallTaxableIncomeCents: 50_000_00,
      adjustedDepletableBasisCents: 80_000_00,
      unitsProduced: 2_000,
      estimatedRecoverableUnits: 10_000,
      idcIncurredCents: 0,
    });
    assert.equal(costWins.selectedMethod, 'COST');
    assert.equal(costWins.allowableDepletionCents, 16_000_00);
  });
});
