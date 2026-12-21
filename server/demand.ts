/**
 * Demand-optimization maths.
 *
 * Every figure the UI shows is derived here from real sales history so the
 * formulas can be unit-tested in isolation and explained in the README.
 */

export interface DemandInput {
  /** Units sold per day, oldest first, one entry per calendar day (zeros kept). */
  dailySales: number[];
  currentStock: number;
  /** Supplier lead time in days. */
  leadTimeDays: number;
  /** Unit cost in PKR, used for EOQ holding cost. */
  unitCost: number;
  /** Fixed cost of placing one order, PKR. */
  orderingCost?: number;
  /** Annual holding-cost rate as a fraction of unit cost (default 25%). */
  holdingRate?: number;
  /** Service-level z-score; 1.65 ≈ 95% in-stock probability. */
  zScore?: number;
  /** Days between stock reviews. */
  reviewPeriodDays?: number;
  /** Exponential-smoothing factor for the forecast (0–1). */
  alpha?: number;
}

export interface DemandResult {
  averageDailyDemand: number;
  demandStdDev: number;
  /** Exponentially smoothed forecast of units per day. */
  forecastDailyDemand: number;
  safetyStock: number;
  reorderPoint: number;
  economicOrderQuantity: number;
  suggestedOrderQuantity: number;
  daysOfStockLeft: number | null;
  risk: "OUT_OF_STOCK" | "SHORTAGE_RISK" | "HEALTHY" | "OVERSTOCK";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance =
    values.reduce((acc, v) => acc + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** Simple exponential smoothing: recent days weigh more than old days. */
export function exponentialSmoothing(values: number[], alpha = 0.3): number {
  if (values.length === 0) return 0;
  let level = values[0];
  for (let i = 1; i < values.length; i++) {
    level = alpha * values[i] + (1 - alpha) * level;
  }
  return level;
}

export function analyseDemand(input: DemandInput): DemandResult {
  const {
    dailySales,
    currentStock,
    leadTimeDays,
    unitCost,
    orderingCost = 500,
    holdingRate = 0.25,
    zScore = 1.65,
    reviewPeriodDays = 7,
    alpha = 0.3,
  } = input;

  const averageDailyDemand = mean(dailySales);
  const demandStdDev = stdDev(dailySales);
  const forecastDailyDemand = exponentialSmoothing(dailySales, alpha);

  // Safety stock covers demand variability during the lead time.
  const safetyStock = zScore * demandStdDev * Math.sqrt(Math.max(leadTimeDays, 0));

  // Reorder when stock falls to expected lead-time demand + safety stock.
  const reorderPoint = forecastDailyDemand * leadTimeDays + safetyStock;

  // Economic Order Quantity: sqrt(2 * annual demand * ordering cost / holding cost per unit-year)
  const annualDemand = forecastDailyDemand * 365;
  const holdingCostPerUnitYear = Math.max(unitCost * holdingRate, 0.01);
  const economicOrderQuantity =
    annualDemand > 0
      ? Math.sqrt((2 * annualDemand * orderingCost) / holdingCostPerUnitYear)
      : 0;

  // Order enough to cover lead time + one review period, back up to the
  // reorder point plus safety buffer, but never less than zero.
  const targetStock =
    forecastDailyDemand * (leadTimeDays + reviewPeriodDays) + safetyStock;
  const suggestedOrderQuantity = Math.max(0, Math.ceil(targetStock - currentStock));

  const daysOfStockLeft =
    forecastDailyDemand > 0 ? currentStock / forecastDailyDemand : null;

  let risk: DemandResult["risk"];
  if (currentStock <= 0) risk = "OUT_OF_STOCK";
  else if (currentStock <= reorderPoint) risk = "SHORTAGE_RISK";
  else if (daysOfStockLeft !== null && daysOfStockLeft > 90) risk = "OVERSTOCK";
  else risk = "HEALTHY";

  return {
    averageDailyDemand: round2(averageDailyDemand),
    demandStdDev: round2(demandStdDev),
    forecastDailyDemand: round2(forecastDailyDemand),
    safetyStock: round2(safetyStock),
    reorderPoint: round2(reorderPoint),
    economicOrderQuantity: Math.round(economicOrderQuantity),
    suggestedOrderQuantity,
    daysOfStockLeft: daysOfStockLeft === null ? null : round2(daysOfStockLeft),
    risk,
  };
}
