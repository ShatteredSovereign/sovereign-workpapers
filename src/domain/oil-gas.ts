/**
 * Oil & Gas Producer & Working-Interest Schedules (DOI, LOS, JIB, Production Runs, COPAS, IDC & Depletion).
 * Uses 8-decimal fixed-point (FIXED8_SCALE = 100_000_000) and integer-cent math with exact penny tie-out.
 */
import {
  FIXED8_SCALE,
  assertFixed8,
  assertNonEmptyText,
  assertNonNegativeCents,
  assertSafeId,
  fail,
  formatFixed8,
  mulCentsByFixed8,
  mulCentsByRatio,
  sumCents,
} from '../core/index.ts';

/** Louisiana statutory oil severance tax default: 12.5% (0.12500000). */
const MAX_PERIOD_LEN = 32;
/** Louisiana statutory oil severance tax default: 12.5% (0.12500000). */
export const LA_OIL_SEVERANCE_FIXED8 = 12_500_000;
/** Louisiana default gas severance rate in cents per MCF (16 cents/MCF baseline, overrideable). */
export const LA_GAS_SEVERANCE_CENTS_PER_MCF = 16;
/** IRC §613A statutory percentage depletion rate: 15.0% (0.15000000). */
export const STATUTORY_DEPLETION_RATE_FIXED8 = 15_000_000;
/** IRC §613A(d)(1) overall taxable income cap for percentage depletion: 65% (0.65000000). */
export const DEPLETION_TAXABLE_INCOME_CAP_FIXED8 = 65_000_000;

/** Interest classification within a Division of Interest (DOI) deck. */
export type DoiInterestType = 'WI' | 'RI' | 'ORRI';

/** Single owner line in a Division of Interest deck. */
export interface DoiOwnerInput {
  readonly ownerId: string;
  readonly ownerName: string;
  readonly interestType: DoiInterestType;
  readonly wiFixed8: number;
  readonly nriFixed8: number;
}

/** Validated Division of Interest deck. */
export interface ValidatedDoiDeck {
  readonly wellId: string;
  readonly wellName: string;
  readonly owners: readonly DoiOwnerInput[];
  readonly totalWiFixed8: number;
  readonly totalRevenueInterestFixed8: number;
}

/** Production run input for BBL oil and MCF gas volumes. */
export interface ProductionRunInput {
  readonly period: string;
  readonly oilBbl: number;
  readonly oilPriceCentsPerBbl: number;
  readonly gasMcf: number;
  readonly gasPriceCentsPerMcf: number;
  readonly oilSeveranceFixed8?: number;
  readonly gasSeveranceCentsPerMcf?: number;
}

/** Owner-level revenue distribution line. */
export interface OwnerRevenueShare {
  readonly ownerId: string;
  readonly ownerName: string;
  readonly interestType: DoiInterestType;
  readonly nriFixed8: number;
  readonly grossShareCents: number;
  readonly severanceShareCents: number;
  readonly netRevenueCents: number;
}

/** Computed production run statement with severance tax and NRI allocations. */
export interface ProductionRunResult {
  readonly wellId: string;
  readonly workpaperRef: string;
  readonly period: string;
  readonly grossOilRevenueCents: number;
  readonly grossGasRevenueCents: number;
  readonly totalGrossRevenueCents: number;
  readonly oilSeveranceTaxCents: number;
  readonly gasSeveranceTaxCents: number;
  readonly totalSeveranceTaxCents: number;
  readonly totalNetRevenueCents: number;
  readonly ownerShares: readonly OwnerRevenueShare[];
}

/** Input for Lease Operating Statement (LOS) & Joint Interest Billing (JIB) with COPAS overhead. */
export interface JibLosInput {
  readonly period: string;
  readonly leaseOperatingExpenseCents: number;
  readonly copasOverheadCents: number;
  readonly workoverExpenseCents: number;
}

/** Owner-level JIB & LOS allocation by Working Interest %. */
export interface OwnerJibShare {
  readonly ownerId: string;
  readonly ownerName: string;
  readonly wiFixed8: number;
  readonly loeShareCents: number;
  readonly copasShareCents: number;
  readonly workoverShareCents: number;
  readonly totalJibCents: number;
}

/** Computed LOS & JIB summary. */
export interface JibLosResult {
  readonly wellId: string;
  readonly workpaperRef: string;
  readonly period: string;
  readonly totalLoeCents: number;
  readonly totalCopasCents: number;
  readonly totalWorkoverCents: number;
  readonly totalJibCents: number;
  readonly ownerShares: readonly OwnerJibShare[];
}

/** Input for IDC and Percentage vs. Cost Depletion comparison (IRC §611 / §613A). */
export interface DepletionInput {
  readonly propertyId: string;
  readonly grossIncomeFromPropertyCents: number;
  readonly propertyNetTaxableIncomeCents: number;
  readonly taxpayerOverallTaxableIncomeCents: number;
  readonly adjustedDepletableBasisCents: number;
  readonly unitsProduced: number;
  readonly estimatedRecoverableUnits: number;
  readonly idcIncurredCents: number;
}

/** Comparison schedule for IDC and Cost vs. Percentage Depletion. */
export interface DepletionResult {
  readonly propertyId: string;
  readonly workpaperRef: string;
  readonly costDepletionCents: number;
  readonly tentativePercentageDepletionCents: number;
  readonly property100PctCapCents: number;
  readonly overall65PctCapCents: number;
  readonly allowablePercentageDepletionCents: number;
  readonly percentageCarryforwardCents: number;
  readonly selectedMethod: 'PERCENTAGE' | 'COST';
  readonly allowableDepletionCents: number;
  readonly idcCurrentDeductionCents: number;
}

/** Validate DOI decimal splits: WI sum == 1.00000000 and NRI+RI+ORRI sum == 1.00000000. */
export function validateDoiDeck(
  wellId: string,
  wellName: string,
  owners: readonly DoiOwnerInput[],
): ValidatedDoiDeck {
  const safeId = assertSafeId(wellId, 'wellId');
  const safeName = assertNonEmptyText(wellName, 'wellName');
  if (owners.length === 0) fail('INVALID_INPUT', 'DOI deck requires at least one owner');
  let wiSum = 0;
  let revSum = 0;
  for (const o of owners) {
    assertSafeId(o.ownerId, 'ownerId');
    assertNonEmptyText(o.ownerName, 'ownerName');
    const wi = assertFixed8(o.wiFixed8, `${o.ownerId}.wiFixed8`);
    const nri = assertFixed8(o.nriFixed8, `${o.ownerId}.nriFixed8`);
    if (o.interestType !== 'WI' && wi !== 0) {
      fail('INVALID_DECIMAL', `Non-WI owner ${o.ownerId} must have wiFixed8 == 0`);
    }
    wiSum += wi;
    revSum += nri;
  }
  if (wiSum !== FIXED8_SCALE) {
    fail('DOI_SUM_MISMATCH', `Working Interest sum must equal 1.00000000 (got ${formatFixed8(wiSum)})`);
  }
  if (revSum !== FIXED8_SCALE) {
    fail('DOI_SUM_MISMATCH', `Revenue Interest sum (NRI+RI+ORRI) must equal 1.00000000 (got ${formatFixed8(revSum)})`);
  }
  return { wellId: safeId, wellName: safeName, owners, totalWiFixed8: wiSum, totalRevenueInterestFixed8: revSum };
}

function findMaxWeightIndex(weights: readonly number[]): number {
  let bestIdx = 0;
  for (let i = 1; i < weights.length; i++) {
    if ((weights[i] ?? 0) > (weights[bestIdx] ?? 0)) bestIdx = i;
  }
  return bestIdx;
}

function allocateExactByFixed8(totalCents: number, weights: readonly number[]): number[] {
  const raw = weights.map((w) => mulCentsByFixed8(totalCents, w));
  const diff = totalCents - sumCents(raw);
  if (diff !== 0 && raw.length > 0) {
    const idx = findMaxWeightIndex(weights);
    raw[idx] = (raw[idx] ?? 0) + diff;
  }
  return raw;
}

/** Compute BBL/MCF production run with Louisiana severance defaults and penny-exact NRI splits. */
function buildOwnerRevenueShares(
  owners: readonly DoiOwnerInput[],
  totalGross: number,
  totalSev: number,
): OwnerRevenueShare[] {
  const nriWeights = owners.map((o) => o.nriFixed8);
  const grossAlloc = allocateExactByFixed8(totalGross, nriWeights);
  const sevAlloc = allocateExactByFixed8(totalSev, nriWeights);
  return owners.map((o, i) => {
    const g = grossAlloc[i] ?? 0;
    const s = sevAlloc[i] ?? 0;
    return {
      ownerId: o.ownerId,
      ownerName: o.ownerName,
      interestType: o.interestType,
      nriFixed8: o.nriFixed8,
      grossShareCents: g,
      severanceShareCents: s,
      netRevenueCents: g - s,
    };
  });
}

/** Compute BBL/MCF production run with Louisiana severance defaults and penny-exact NRI splits. */
export function computeProductionRun(
  deck: ValidatedDoiDeck,
  input: ProductionRunInput,
): ProductionRunResult {
  const period = assertNonEmptyText(input.period, 'period', MAX_PERIOD_LEN);
  const oilBbl = assertNonNegativeCents(input.oilBbl, 'oilBbl');
  const gasMcf = assertNonNegativeCents(input.gasMcf, 'gasMcf');
  const grossOil = oilBbl * assertNonNegativeCents(input.oilPriceCentsPerBbl, 'oilPriceCentsPerBbl');
  const grossGas = gasMcf * assertNonNegativeCents(input.gasPriceCentsPerMcf, 'gasPriceCentsPerMcf');
  const oilSevRate = assertFixed8(input.oilSeveranceFixed8 ?? LA_OIL_SEVERANCE_FIXED8, 'oilSeveranceFixed8');
  const gasSevPerMcf = assertNonNegativeCents(
    input.gasSeveranceCentsPerMcf ?? LA_GAS_SEVERANCE_CENTS_PER_MCF,
    'gasSeveranceCentsPerMcf',
  );
  const totalGross = grossOil + grossGas;
  const oilSev = mulCentsByFixed8(grossOil, oilSevRate);
  const gasSev = gasMcf * gasSevPerMcf;
  const totalSev = oilSev + gasSev;
  return {
    wellId: deck.wellId,
    workpaperRef: 'WP-OG-01',
    period,
    grossOilRevenueCents: grossOil,
    grossGasRevenueCents: grossGas,
    totalGrossRevenueCents: totalGross,
    oilSeveranceTaxCents: oilSev,
    gasSeveranceTaxCents: gasSev,
    totalSeveranceTaxCents: totalSev,
    totalNetRevenueCents: totalGross - totalSev,
    ownerShares: buildOwnerRevenueShares(deck.owners, totalGross, totalSev),
  };
}

/** Allocate Lease Operating Statement (LOS), COPAS overhead, and workover JIB by exact WI%. */
export function computeJibAndLos(deck: ValidatedDoiDeck, input: JibLosInput): JibLosResult {
  const period = assertNonEmptyText(input.period, 'period', MAX_PERIOD_LEN);
  const loe = assertNonNegativeCents(input.leaseOperatingExpenseCents, 'leaseOperatingExpenseCents');
  const copas = assertNonNegativeCents(input.copasOverheadCents, 'copasOverheadCents');
  const workover = assertNonNegativeCents(input.workoverExpenseCents, 'workoverExpenseCents');

  const wiOwners = deck.owners.filter((o) => o.interestType === 'WI' && o.wiFixed8 > 0);
  const wiWeights = wiOwners.map((o) => o.wiFixed8);
  const loeAlloc = allocateExactByFixed8(loe, wiWeights);
  const copasAlloc = allocateExactByFixed8(copas, wiWeights);
  const woAlloc = allocateExactByFixed8(workover, wiWeights);

  const ownerShares: OwnerJibShare[] = wiOwners.map((o, i) => {
    const l = loeAlloc[i] ?? 0;
    const c = copasAlloc[i] ?? 0;
    const w = woAlloc[i] ?? 0;
    return {
      ownerId: o.ownerId,
      ownerName: o.ownerName,
      wiFixed8: o.wiFixed8,
      loeShareCents: l,
      copasShareCents: c,
      workoverShareCents: w,
      totalJibCents: l + c + w,
    };
  });

  return {
    wellId: deck.wellId,
    workpaperRef: 'WP-OG-02',
    period,
    totalLoeCents: loe,
    totalCopasCents: copas,
    totalWorkoverCents: workover,
    totalJibCents: loe + copas + workover,
    ownerShares,
  };
}

/** Compute IDC and Percentage (15%, 100%/65% caps) vs. Cost Depletion comparison schedule. */
export function computeDepletionSchedule(input: DepletionInput): DepletionResult {
  const propertyId = assertSafeId(input.propertyId, 'propertyId');
  const grossInc = assertNonNegativeCents(input.grossIncomeFromPropertyCents, 'grossIncomeFromPropertyCents');
  const propNet = assertNonNegativeCents(input.propertyNetTaxableIncomeCents, 'propertyNetTaxableIncomeCents');
  const overallNet = assertNonNegativeCents(input.taxpayerOverallTaxableIncomeCents, 'taxpayerOverallTaxableIncomeCents');
  const basis = assertNonNegativeCents(input.adjustedDepletableBasisCents, 'adjustedDepletableBasisCents');
  const produced = assertNonNegativeCents(input.unitsProduced, 'unitsProduced');
  const recoverable = assertNonNegativeCents(input.estimatedRecoverableUnits, 'estimatedRecoverableUnits');
  const idc = assertNonNegativeCents(input.idcIncurredCents, 'idcIncurredCents');

  const costDepl = recoverable === 0 ? 0 : Math.min(basis, mulCentsByRatio(basis, produced, recoverable));
  const tentativePct = mulCentsByFixed8(grossInc, STATUTORY_DEPLETION_RATE_FIXED8);
  const propCap = propNet;
  const overallCap = mulCentsByFixed8(overallNet, DEPLETION_TAXABLE_INCOME_CAP_FIXED8);
  const afterPropCap = Math.min(tentativePct, propCap);
  const allowablePct = Math.min(afterPropCap, overallCap);
  const carryforward = Math.max(0, afterPropCap - allowablePct);
  const selectedMethod = allowablePct > costDepl ? 'PERCENTAGE' : 'COST';

  return {
    propertyId,
    workpaperRef: 'WP-OG-03',
    costDepletionCents: costDepl,
    tentativePercentageDepletionCents: tentativePct,
    property100PctCapCents: propCap,
    overall65PctCapCents: overallCap,
    allowablePercentageDepletionCents: allowablePct,
    percentageCarryforwardCents: carryforward,
    selectedMethod,
    allowableDepletionCents: Math.max(costDepl, allowablePct),
    idcCurrentDeductionCents: idc,
  };
}
