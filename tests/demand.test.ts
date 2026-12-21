import { describe, expect, it } from "vitest";
import { analyseDemand, exponentialSmoothing, mean, stdDev } from "../server/demand";

describe("demand maths helpers", () => {
  it("computes mean and sample standard deviation", () => {
    expect(mean([2, 4, 6])).toBe(4);
    expect(mean([])).toBe(0);
    expect(stdDev([5, 5, 5])).toBe(0);
    expect(stdDev([2, 4, 6])).toBeCloseTo(2);
  });

  it("exponential smoothing weighs recent days more", () => {
    const rising = exponentialSmoothing([...Array(10).fill(1), 10], 0.3);
    const falling = exponentialSmoothing([10, ...Array(10).fill(1)], 0.3);
    expect(rising).toBeGreaterThan(falling);
    expect(exponentialSmoothing([])).toBe(0);
  });
});

describe("analyseDemand", () => {
  const steadySales = Array(90).fill(10);

  it("forecasts steady demand and computes reorder point", () => {
    const result = analyseDemand({
      dailySales: steadySales,
      currentStock: 100,
      leadTimeDays: 3,
      unitCost: 100,
    });
    expect(result.averageDailyDemand).toBe(10);
    expect(result.forecastDailyDemand).toBe(10);
    expect(result.safetyStock).toBe(0); // no variability
    expect(result.reorderPoint).toBe(30); // 10/day x 3 days
    expect(result.daysOfStockLeft).toBe(10);
    expect(result.risk).toBe("HEALTHY");
    expect(result.suggestedOrderQuantity).toBe(0); // 100 covers lead + review
  });

  it("adds safety stock when demand is variable", () => {
    const variable = Array.from({ length: 90 }, (_, i) => (i % 2 === 0 ? 2 : 18));
    const result = analyseDemand({
      dailySales: variable,
      currentStock: 500,
      leadTimeDays: 4,
      unitCost: 100,
    });
    expect(result.demandStdDev).toBeGreaterThan(7);
    expect(result.safetyStock).toBeGreaterThan(20);
    expect(result.reorderPoint).toBeGreaterThan(result.forecastDailyDemand * 4);
  });

  it("flags shortage risk and suggests an order below the reorder point", () => {
    const result = analyseDemand({
      dailySales: steadySales,
      currentStock: 20,
      leadTimeDays: 3,
      unitCost: 100,
    });
    expect(result.risk).toBe("SHORTAGE_RISK");
    // target = 10 x (3 + 7) + 0 = 100, stock 20 -> order 80
    expect(result.suggestedOrderQuantity).toBe(80);
  });

  it("flags out of stock and overstock", () => {
    expect(
      analyseDemand({ dailySales: steadySales, currentStock: 0, leadTimeDays: 2, unitCost: 50 }).risk,
    ).toBe("OUT_OF_STOCK");
    expect(
      analyseDemand({ dailySales: Array(90).fill(1), currentStock: 500, leadTimeDays: 2, unitCost: 50 }).risk,
    ).toBe("OVERSTOCK");
  });

  it("computes a positive EOQ that grows with demand", () => {
    const low = analyseDemand({ dailySales: Array(90).fill(2), currentStock: 50, leadTimeDays: 3, unitCost: 200 });
    const high = analyseDemand({ dailySales: Array(90).fill(20), currentStock: 50, leadTimeDays: 3, unitCost: 200 });
    expect(low.economicOrderQuantity).toBeGreaterThan(0);
    expect(high.economicOrderQuantity).toBeGreaterThan(low.economicOrderQuantity);
  });

  it("handles a product with no sales history", () => {
    const result = analyseDemand({ dailySales: Array(90).fill(0), currentStock: 10, leadTimeDays: 3, unitCost: 100 });
    expect(result.forecastDailyDemand).toBe(0);
    expect(result.daysOfStockLeft).toBeNull();
    expect(result.suggestedOrderQuantity).toBe(0);
  });
});
