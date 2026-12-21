import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/app";
import { openDatabase, type DB } from "../server/db";
import { seedDatabase } from "../server/seed";
import { crateUnits, parseSpokenQuantity } from "../shared/scan";
import {
  isLowConfidence,
  mapModelPredictions,
  mapOcrText,
  mergeSuggestions,
  validateImageDataUrl,
} from "../shared/product-recognition";

describe("spoken quantity parsing", () => {
  it("parses digits inside sentences", () => {
    expect(parseSpokenQuantity("26")).toBe(26);
    expect(parseSpokenQuantity("I have 26 of these")).toBe(26);
    expect(parseSpokenQuantity("add 3 crates please")).toBe(3);
  });
  it("parses number words", () => {
    expect(parseSpokenQuantity("twenty six")).toBe(26);
    expect(parseSpokenQuantity("forty-five")).toBe(45);
    expect(parseSpokenQuantity("I have twelve")).toBe(12);
    expect(parseSpokenQuantity("a dozen")).toBe(12);
    expect(parseSpokenQuantity("two dozen")).toBe(24);
  });
  it("returns null when there is no quantity", () => {
    expect(parseSpokenQuantity("hello there")).toBeNull();
    expect(parseSpokenQuantity("")).toBeNull();
  });
});

describe("crate maths", () => {
  it("computes crates x pack size + loose units", () => {
    expect(crateUnits(3, 24, 2)).toBe(74);
    expect(crateUnits(1, 24)).toBe(24);
    expect(crateUnits(0, 24, 5)).toBe(5);
  });
  it("rejects invalid crate inputs", () => {
    expect(() => crateUnits(-1, 24)).toThrow();
    expect(() => crateUnits(1, 0)).toThrow();
    expect(() => crateUnits(1.5, 24)).toThrow();
  });
});

describe("AI product identification mapping", () => {
  it("maps a cold-drink bottle label to Beverages > Cold Drinks", () => {
    const [s] = mapModelPredictions([{ className: "pop bottle, soda bottle", probability: 0.82 }]);
    expect(s.categoryName).toBe("Beverages");
    expect(s.subcategoryName).toBe("Cold Drinks");
    expect(s.confidence).toBeCloseTo(0.82);
  });
  it("maps a water bottle to Beverages > Water", () => {
    const [s] = mapModelPredictions([{ className: "water bottle", probability: 0.9 }]);
    expect(s.subcategoryName).toBe("Water");
  });
  it("maps a packet label towards spices/masala", () => {
    const [s] = mapModelPredictions([{ className: "packet", probability: 0.6 }]);
    expect(s.categoryName).toBe("Groceries & Staples");
    expect(s.subcategoryName).toBe("Spices");
  });
  it("maps soap to household soap & dishwash", () => {
    const [s] = mapModelPredictions([{ className: "soap dispenser", probability: 0.7 }]);
    expect(s.categoryName).toBe("Household & Cleaning");
    expect(s.subcategoryName).toBe("Soap & Dishwash");
  });
  it("reads brand and masala words from OCR packaging text", () => {
    const pepsi = mapOcrText("PEPSI 1.5 Litre");
    expect(pepsi[0].brandName).toBe("Pepsi");
    expect(pepsi[0].subcategoryName).toBe("Cold Drinks");
    const masala = mapOcrText("National Garam Masala Powder 100g");
    expect(masala[0].subcategoryName).toBe("Spices");
    const soap = mapOcrText("Lifebuoy Soap Total 10");
    expect(soap[0].brandName).toBe("Lifebuoy");
  });
  it("merging model + OCR boosts agreeing suggestions and carries the brand", () => {
    const merged = mergeSuggestions(
      mapModelPredictions([{ className: "pop bottle, soda bottle", probability: 0.6 }]),
      mapOcrText("PEPSI"),
    );
    expect(merged[0].confidence).toBeGreaterThan(0.85);
    expect(merged.some((s) => s.brandName === "Pepsi")).toBe(true);
  });
  it("flags low-confidence identification", () => {
    expect(isLowConfidence([])).toBe(true);
    expect(isLowConfidence(mapModelPredictions([{ className: "packet", probability: 0.1 }]))).toBe(true);
    expect(isLowConfidence(mapModelPredictions([{ className: "water bottle", probability: 0.9 }]))).toBe(false);
  });
  it("validates uploaded images by type and size", () => {
    const tinyPng = "data:image/png;base64," + Buffer.alloc(500, 1).toString("base64");
    expect(validateImageDataUrl(tinyPng).ok).toBe(true);
    expect(validateImageDataUrl("data:text/plain;base64,aGVsbG8=").ok).toBe(false);
    expect(validateImageDataUrl("not-a-data-url").ok).toBe(false);
    const huge = "data:image/jpeg;base64," + Buffer.alloc(3 * 1024 * 1024, 1).toString("base64");
    expect(validateImageDataUrl(huge).ok).toBe(false);
  });
});

describe("barcode scan API", () => {
  let db: DB;
  let app: ReturnType<typeof createApp>;
  beforeEach(() => {
    db = openDatabase(":memory:");
    seedDatabase(db);
    app = createApp(db);
  });

  it("finds a seeded product by unit barcode with brand/subcategory", async () => {
    const res = await request(app).get("/api/products/barcode/5449000000996");
    expect(res.status).toBe(200);
    expect(res.body.found).toBe(true);
    expect(res.body.matchType).toBe("UNIT");
    expect(res.body.product.name).toContain("Coca-Cola");
    expect(res.body.product.brandName).toBe("Coca-Cola");
    expect(res.body.product.categoryName).toBe("Beverages");
    expect(res.body.product.subcategoryName).toBe("Cold Drinks");
    expect(res.body.product.packSize).toBe(24);
  });

  it("recognises a crate barcode as CRATE match", async () => {
    const res = await request(app).get("/api/products/barcode/5449000001009");
    expect(res.body.found).toBe(true);
    expect(res.body.matchType).toBe("CRATE");
  });

  it("reports unknown barcodes as not found", async () => {
    const res = await request(app).get("/api/products/barcode/0000000000000");
    expect(res.body.found).toBe(false);
    expect(res.body.product).toBeNull();
  });

  it("scan stock-in by units updates stock and writes a movement", async () => {
    const before = (await request(app).get("/api/products/barcode/4060800101234")).body.product;
    const res = await request(app).post("/api/scan/stock-in").send({
      barcode: "4060800101234", mode: "UNITS", quantity: 26,
    });
    expect(res.status).toBe(201);
    expect(res.body.unitsAdded).toBe(26);
    expect(res.body.product.stock).toBe(before.stock + 26);
    const history = await request(app).get(`/api/stock-movements?productId=${before.id}`);
    expect(history.body[0].reason).toContain("Scan stock-in");
    expect(history.body[0].reference).toBe("SCAN");
  });

  it("crate scan stock-in registers crates x pack size + loose", async () => {
    const before = (await request(app).get("/api/products/barcode/5449000000996")).body.product;
    const res = await request(app).post("/api/scan/stock-in").send({
      barcode: "5449000001009", mode: "CRATES", crates: 3, looseUnits: 2,
    });
    expect(res.status).toBe(201);
    expect(res.body.unitsAdded).toBe(74);
    expect(res.body.product.stock).toBe(before.stock + 74);
  });

  it("rejects zero quantity and unknown barcode stock-in", async () => {
    expect(
      (await request(app).post("/api/scan/stock-in").send({ barcode: "5449000000996", mode: "UNITS", quantity: 0 })).status,
    ).toBe(400);
    expect(
      (await request(app).post("/api/scan/stock-in").send({ barcode: "1111111111111", mode: "UNITS", quantity: 5 })).status,
    ).toBe(404);
  });

  it("unknown-barcode flow: create product with category/subcategory/brand, then barcode is recognised", async () => {
    const categories = await request(app).get("/api/categories");
    const beverages = categories.body.find((c: { name: string }) => c.name === "Beverages");
    const sub = await request(app).post("/api/subcategories").send({ categoryId: beverages.id, name: "Cold Drinks" });
    const brand = await request(app).post("/api/brands").send({ name: "Pakola" });
    const created = await request(app).post("/api/products").send({
      sku: "BV-100", barcode: "8964000099999", crateBarcode: "8964000099998",
      name: "Pakola Cream Soda 1.5L", categoryId: beverages.id,
      subcategoryId: sub.body.id, brandId: brand.body.id,
      costPrice: 130, salePrice: 160, stock: 26, reorderLevel: 12, unit: "bottle", packSize: 24,
    });
    expect(created.status).toBe(201);
    expect(created.body.subcategoryName).toBe("Cold Drinks");
    expect(created.body.brandName).toBe("Pakola");

    const lookup = await request(app).get("/api/products/barcode/8964000099999");
    expect(lookup.body.found).toBe(true);
    expect(lookup.body.product.stock).toBe(26);
  });

  it("photo-confirm flow: creating a product in the identified category records stock", async () => {
    // Simulates the confirm step after AI identification of a masala packet.
    const categories = await request(app).get("/api/categories");
    const groceries = categories.body.find((c: { name: string }) => c.name === "Groceries & Staples");
    const sub = await request(app).post("/api/subcategories").send({ categoryId: groceries.id, name: "Spices" });
    const brand = await request(app).post("/api/brands").send({ name: "Shan" });
    const created = await request(app).post("/api/products").send({
      sku: "PHOTO-TEST1", name: "Masala / spice packet", categoryId: groceries.id,
      subcategoryId: sub.body.id, brandId: brand.body.id,
      costPrice: 90, salePrice: 120, stock: 26, reorderLevel: 10, unit: "packet", packSize: 12,
    });
    expect(created.status).toBe(201);
    expect(created.body.categoryName).toBe("Groceries & Staples");
    expect(created.body.subcategoryName).toBe("Spices");
    const history = await request(app).get(`/api/stock-movements?productId=${created.body.id}`);
    expect(history.body.length).toBeGreaterThan(0);
    expect(history.body[0].stockAfter).toBe(26);
  });

  it("validates product image uploads and vision identify without a key", async () => {
    const product = (await request(app).get("/api/products/barcode/5449000000996")).body.product;
    const bad = await request(app).post(`/api/products/${product.id}/image`).send({
      imageDataUrl: "data:text/plain;base64,aGVsbG8=",
    });
    expect(bad.status).toBe(400);

    const identify = await request(app).post("/api/scan/identify").send({
      imageDataUrl: "data:image/png;base64," + Buffer.alloc(500, 1).toString("base64"),
    });
    expect(identify.status).toBe(200);
    expect(identify.body.configured).toBe(false);
  });
});
