import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/app";
import { openDatabase, type DB } from "../server/db";
import { seedDatabase } from "../server/seed";

let db: DB;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  seedDatabase(db);
  app = createApp(db);
});

const firstProduct = async () => {
  const res = await request(app).get("/api/products?pageSize=1&sort=name");
  return res.body.items[0];
};

describe("seed data and dashboard", () => {
  it("seeds a realistic store with sales history", async () => {
    const res = await request(app).get("/api/dashboard");
    expect(res.status).toBe(200);
    expect(res.body.kpis.totalProducts).toBeGreaterThanOrEqual(25);
    expect(res.body.kpis.stockValue).toBeGreaterThan(0);
    expect(res.body.salesTrend).toHaveLength(30);
    expect(res.body.kpis.todaySales).toBeGreaterThan(0);
  });

  it("demand endpoint returns a forecast for every product", async () => {
    const res = await request(app).get("/api/demand");
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(25);
    for (const item of res.body.items) {
      expect(item.forecastDailyDemand).toBeGreaterThanOrEqual(0);
      expect(["OUT_OF_STOCK", "SHORTAGE_RISK", "HEALTHY", "OVERSTOCK"]).toContain(item.risk);
    }
  });
});

describe("products CRUD and validation", () => {
  it("creates, updates and deletes a product", async () => {
    const categories = await request(app).get("/api/categories");
    const created = await request(app).post("/api/products").send({
      sku: "TEST-001", name: "Test Product", categoryId: categories.body[0].id,
      costPrice: 50, salePrice: 80, stock: 20, reorderLevel: 5, unit: "pcs",
    });
    expect(created.status).toBe(201);
    expect(created.body.stock).toBe(20);

    const updated = await request(app).put(`/api/products/${created.body.id}`).send({
      sku: "TEST-001", name: "Test Product v2", categoryId: categories.body[0].id,
      costPrice: 55, salePrice: 90, stock: 15, reorderLevel: 5, unit: "pcs",
    });
    expect(updated.status).toBe(200);
    expect(updated.body.stock).toBe(15);

    // The stock change must appear in the audit history.
    const history = await request(app).get(`/api/stock-movements?productId=${created.body.id}`);
    expect(history.body.some((m: { type: string }) => m.type === "ADJUSTMENT")).toBe(true);

    const deleted = await request(app).delete(`/api/products/${created.body.id}`);
    expect(deleted.status).toBe(204);
  });

  it("rejects duplicate SKU, negative prices and missing fields", async () => {
    const existing = await firstProduct();
    const duplicate = await request(app).post("/api/products").send({
      sku: existing.sku, name: "Copy", categoryId: existing.categoryId,
      costPrice: 10, salePrice: 20, stock: 1, reorderLevel: 1,
    });
    expect(duplicate.status).toBe(409);

    const negative = await request(app).post("/api/products").send({
      sku: "TEST-NEG", name: "Bad", categoryId: existing.categoryId,
      costPrice: -5, salePrice: 20, stock: 1, reorderLevel: 1,
    });
    expect(negative.status).toBe(400);

    const missing = await request(app).post("/api/products").send({ name: "No SKU" });
    expect(missing.status).toBe(400);
  });

  it("searches, filters and paginates products", async () => {
    const search = await request(app).get("/api/products?search=sugar");
    expect(search.body.items.some((p: { name: string }) => p.name.toLowerCase().includes("sugar"))).toBe(true);

    const low = await request(app).get("/api/products?status=LOW_STOCK&pageSize=100");
    for (const p of low.body.items) expect(p.status).toBe("LOW_STOCK");

    const page2 = await request(app).get("/api/products?page=2&pageSize=10");
    expect(page2.body.page).toBe(2);
    expect(page2.body.items.length).toBeGreaterThan(0);
  });
});

describe("sales / POS", () => {
  it("completes a multi-item sale and decrements stock atomically", async () => {
    const list = await request(app).get("/api/products?pageSize=100&status=IN_STOCK");
    const [a, b] = list.body.items;
    const res = await request(app).post("/api/sales").send({
      customerName: "Test Customer",
      discount: 10,
      items: [
        { productId: a.id, quantity: 2 },
        { productId: b.id, quantity: 1 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.invoiceNo).toMatch(/^INV-\d+$/);
    expect(res.body.total).toBeCloseTo(a.salePrice * 2 + b.salePrice - 10);

    const after = await request(app).get(`/api/products?search=${encodeURIComponent(a.sku)}`);
    expect(after.body.items[0].stock).toBe(a.stock - 2);
  });

  it("refuses to oversell and leaves stock untouched", async () => {
    const product = await firstProduct();
    const res = await request(app).post("/api/sales").send({
      items: [{ productId: product.id, quantity: product.stock + 100 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Not enough stock");

    const after = await request(app).get(`/api/products?search=${encodeURIComponent(product.sku)}`);
    expect(after.body.items[0].stock).toBe(product.stock);
  });

  it("rejects empty sales and excessive discount", async () => {
    expect((await request(app).post("/api/sales").send({ items: [] })).status).toBe(400);
    const product = await firstProduct();
    const res = await request(app).post("/api/sales").send({
      discount: 999999,
      items: [{ productId: product.id, quantity: 1 }],
    });
    expect(res.status).toBe(400);
  });
});

describe("stock movements", () => {
  it("records stock in/out and prevents negative stock", async () => {
    const product = await firstProduct();
    const inRes = await request(app).post("/api/stock-movements").send({
      productId: product.id, type: "IN", quantity: 5, reason: "Delivery",
    });
    expect(inRes.status).toBe(201);
    expect(inRes.body.product.stock).toBe(product.stock + 5);

    const outTooMuch = await request(app).post("/api/stock-movements").send({
      productId: product.id, type: "OUT", quantity: product.stock + 100,
    });
    expect(outTooMuch.status).toBe(400);
    expect(outTooMuch.body.error).toContain("below zero");
  });
});

describe("purchase orders", () => {
  it("creates an order and receiving it increments stock once only", async () => {
    const suppliers = await request(app).get("/api/suppliers");
    const product = await firstProduct();
    const created = await request(app).post("/api/purchase-orders").send({
      supplierId: suppliers.body[0].id,
      items: [{ productId: product.id, quantity: 12 }],
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("ORDERED");
    expect(created.body.total).toBeCloseTo(12 * product.costPrice);

    const received = await request(app).post(`/api/purchase-orders/${created.body.id}/receive`);
    expect(received.status).toBe(200);
    expect(received.body.status).toBe("RECEIVED");

    const after = await request(app).get(`/api/products?search=${encodeURIComponent(product.sku)}`);
    expect(after.body.items[0].stock).toBe(product.stock + 12);

    const again = await request(app).post(`/api/purchase-orders/${created.body.id}/receive`);
    expect(again.status).toBe(409);
  });
});

describe("reports and CSV export", () => {
  it("returns inventory and sales reports", async () => {
    const inventory = await request(app).get("/api/reports/inventory");
    expect(inventory.body.totalCostValue).toBeGreaterThan(0);
    const sales = await request(app).get("/api/reports/sales?days=30");
    expect(sales.body.totalRevenue).toBeGreaterThan(0);
    expect(sales.body.byCategory.length).toBeGreaterThan(0);
  });

  it("exports CSV files with headers", async () => {
    for (const url of ["/api/reports/inventory.csv", "/api/reports/low-stock.csv", "/api/reports/sales.csv", "/api/reports/demand.csv"]) {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/csv");
      expect(res.text.split("\n")[0]).toContain(",");
    }
  });
});
