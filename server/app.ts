import express, { type Request, type Response, type NextFunction } from "express";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { DB } from "./db.js";
import { analyseDemand } from "./demand.js";
import { crateUnits } from "../shared/scan.js";
import { validateImageDataUrl } from "../shared/product-recognition.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const idParam = (req: Request): number => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Invalid id");
  return id;
};

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const message = result.error.issues
      .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
      .join("; ");
    throw new HttpError(400, message);
  }
  return result.data;
}

const productSchema = z.object({
  sku: z.string().trim().min(1).max(40),
  barcode: z.string().trim().max(40).optional().default(""),
  name: z.string().trim().min(2).max(160),
  categoryId: z.number().int().positive(),
  subcategoryId: z.number().int().positive().nullable().optional(),
  brandId: z.number().int().positive().nullable().optional(),
  packSize: z.number().int().positive().max(10000).optional().default(1),
  crateBarcode: z.string().trim().max(40).optional().default(""),
  supplierId: z.number().int().positive().nullable().optional(),
  costPrice: z.number().min(0),
  salePrice: z.number().min(0),
  stock: z.number().int().min(0),
  reorderLevel: z.number().int().min(0),
  unit: z.string().trim().min(1).max(20).default("pcs"),
  expiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .nullable()
    .optional(),
});

const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(""),
});

const supplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  contactPerson: z.string().trim().max(80).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  email: z.string().trim().email().or(z.literal("")).optional().default(""),
  address: z.string().trim().max(300).optional().default(""),
  leadTimeDays: z.number().int().min(0).max(90).default(3),
});

const movementSchema = z.object({
  productId: z.number().int().positive(),
  type: z.enum(["IN", "OUT", "ADJUSTMENT"]),
  quantity: z.number().int().refine((n) => n !== 0, "Quantity cannot be zero"),
  reason: z.string().trim().max(300).optional().default(""),
});

const saleSchema = z.object({
  customerName: z.string().trim().max(100).optional().default("Walk-in customer"),
  discount: z.number().min(0).optional().default(0),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().positive(),
      }),
    )
    .min(1, "Add at least one item"),
});

const poSchema = z.object({
  supplierId: z.number().int().positive(),
  status: z.enum(["DRAFT", "ORDERED"]).optional().default("ORDERED"),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().positive(),
        unitCost: z.number().min(0).optional(),
      }),
    )
    .min(1, "Add at least one item"),
});

interface ProductRow {
  id: number;
  sku: string;
  barcode: string;
  name: string;
  category_id: number;
  category_name: string;
  subcategory_id: number | null;
  subcategory_name: string | null;
  brand_id: number | null;
  brand_name: string | null;
  pack_size: number;
  crate_barcode: string;
  image_url: string;
  supplier_id: number | null;
  supplier_name: string | null;
  cost_price: number;
  sale_price: number;
  stock: number;
  reorder_level: number;
  unit: string;
  expiry_date: string | null;
  created_at: string;
}

const PRODUCT_SELECT = `
  SELECT p.*, c.name AS category_name, sc.name AS subcategory_name,
         b.name AS brand_name, s.name AS supplier_name
  FROM products p
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN subcategories sc ON sc.id = p.subcategory_id
  LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN suppliers s ON s.id = p.supplier_id`;

function productView(row: ProductRow) {
  const status =
    row.stock <= 0 ? "OUT_OF_STOCK" : row.stock <= row.reorder_level ? "LOW_STOCK" : "IN_STOCK";
  return {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    subcategoryId: row.subcategory_id,
    subcategoryName: row.subcategory_name,
    brandId: row.brand_id,
    brandName: row.brand_name,
    packSize: row.pack_size ?? 1,
    crateBarcode: row.crate_barcode ?? "",
    imageUrl: row.image_url ?? "",
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    costPrice: row.cost_price,
    salePrice: row.sale_price,
    marginPercent:
      row.sale_price > 0
        ? Math.round(((row.sale_price - row.cost_price) / row.sale_price) * 1000) / 10
        : 0,
    stock: row.stock,
    reorderLevel: row.reorder_level,
    unit: row.unit,
    expiryDate: row.expiry_date,
    stockValue: Math.round(row.stock * row.cost_price),
    status,
  };
}

function getProduct(db: DB, id: number): ProductRow {
  const row = db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(id) as ProductRow | undefined;
  if (!row) throw new HttpError(404, "Product not found");
  return row;
}

function nextNumber(db: DB, table: "sales" | "purchase_orders", column: string, prefix: string, base: number): string {
  const row = db
    .prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(${column}, ${prefix.length + 2}) AS INTEGER)), ${base}) AS n FROM ${table}`)
    .get() as { n: number };
  return `${prefix}-${row.n + 1}`;
}

/** Daily units sold for a product over the last `days` calendar days. */
function dailySalesSeries(db: DB, productId: number, days = 90): number[] {
  const rows = db
    .prepare(
      `SELECT DATE(s.created_at) AS day, SUM(si.quantity) AS qty
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE si.product_id = ? AND DATE(s.created_at) >= DATE('now', ?)
       GROUP BY DATE(s.created_at)`,
    )
    .all(productId, `-${days - 1} days`) as { day: string; qty: number }[];
  const byDay = new Map(rows.map((r) => [r.day, r.qty]));
  const series: number[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    series.push(byDay.get(d.toISOString().slice(0, 10)) ?? 0);
  }
  return series;
}

function demandForAll(db: DB) {
  const products = db.prepare(`${PRODUCT_SELECT} ORDER BY p.name`).all() as ProductRow[];
  const suppliers = new Map(
    (db.prepare("SELECT id, lead_time_days FROM suppliers").all() as { id: number; lead_time_days: number }[]).map(
      (s) => [s.id, s.lead_time_days],
    ),
  );
  return products.map((p) => {
    const analysis = analyseDemand({
      dailySales: dailySalesSeries(db, p.id),
      currentStock: p.stock,
      leadTimeDays: p.supplier_id ? (suppliers.get(p.supplier_id) ?? 3) : 3,
      unitCost: p.cost_price,
    });
    return { product: productView(p), ...analysis };
  });
}

function toCsv(headers: string[], rows: (string | number | null)[][]): string {
  const escape = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(","), ...rows.map((r) => r.map(escape).join(","))].join("\n") + "\n";
}

export function createApp(db: DB) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => res.json({ ok: true, service: "general-store-inventory" }));

  // ---------- Dashboard ----------
  app.get("/api/dashboard", (_req, res) => {
    const totals = db
      .prepare(
        `SELECT COUNT(*) AS products,
                COALESCE(SUM(stock * cost_price), 0) AS stock_value,
                SUM(CASE WHEN stock > 0 AND stock <= reorder_level THEN 1 ELSE 0 END) AS low_stock,
                SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) AS out_of_stock
         FROM products`,
      )
      .get() as { products: number; stock_value: number; low_stock: number; out_of_stock: number };
    const today = db
      .prepare(
        `SELECT COALESCE(SUM(total),0) AS revenue, COUNT(*) AS invoices
         FROM sales WHERE DATE(created_at) = DATE('now')`,
      )
      .get() as { revenue: number; invoices: number };
    const pendingPOs = db
      .prepare("SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('DRAFT','ORDERED')")
      .get() as { n: number };
    const trend = db
      .prepare(
        `SELECT DATE(created_at) AS day, SUM(total) AS revenue, COUNT(*) AS invoices
         FROM sales WHERE DATE(created_at) >= DATE('now', '-29 days')
         GROUP BY DATE(created_at) ORDER BY day`,
      )
      .all() as { day: string; revenue: number; invoices: number }[];
    const trendByDay = new Map(trend.map((t) => [t.day, t]));
    const salesTrend = Array.from({ length: 30 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (29 - i));
      const key = d.toISOString().slice(0, 10);
      const row = trendByDay.get(key);
      return { day: key, revenue: Math.round(row?.revenue ?? 0), invoices: row?.invoices ?? 0 };
    });
    const categoryStock = db
      .prepare(
        `SELECT c.name, COUNT(p.id) AS products, COALESCE(SUM(p.stock),0) AS units,
                COALESCE(SUM(p.stock * p.cost_price),0) AS value
         FROM categories c LEFT JOIN products p ON p.category_id = c.id
         GROUP BY c.id ORDER BY value DESC`,
      )
      .all() as { name: string; products: number; units: number; value: number }[];
    const topProducts = db
      .prepare(
        `SELECT p.name, SUM(si.quantity) AS units, SUM(si.line_total) AS revenue
         FROM sale_items si JOIN products p ON p.id = si.product_id
         JOIN sales s ON s.id = si.sale_id
         WHERE DATE(s.created_at) >= DATE('now', '-29 days')
         GROUP BY p.id ORDER BY revenue DESC LIMIT 5`,
      )
      .all() as { name: string; units: number; revenue: number }[];
    const lowStock = (
      db
        .prepare(`${PRODUCT_SELECT} WHERE p.stock <= p.reorder_level ORDER BY p.stock ASC LIMIT 8`)
        .all() as ProductRow[]
    ).map(productView);
    const demand = demandForAll(db);
    const forecastSummary = {
      shortageRisk: demand.filter((d) => d.risk === "SHORTAGE_RISK" || d.risk === "OUT_OF_STOCK").length,
      overstock: demand.filter((d) => d.risk === "OVERSTOCK").length,
      suggestedOrderValue: Math.round(
        demand.reduce((sum, d) => sum + d.suggestedOrderQuantity * d.product.costPrice, 0),
      ),
      topReorder: demand
        .filter((d) => d.suggestedOrderQuantity > 0)
        .sort((a, b) => b.suggestedOrderQuantity - a.suggestedOrderQuantity)
        .slice(0, 5)
        .map((d) => ({
          name: d.product.name,
          stock: d.product.stock,
          forecastDailyDemand: d.forecastDailyDemand,
          suggestedOrderQuantity: d.suggestedOrderQuantity,
          daysOfStockLeft: d.daysOfStockLeft,
          risk: d.risk,
        })),
    };

    res.json({
      kpis: {
        totalProducts: totals.products,
        stockValue: Math.round(totals.stock_value),
        lowStockCount: totals.low_stock ?? 0,
        outOfStockCount: totals.out_of_stock ?? 0,
        todaySales: Math.round(today.revenue),
        todayInvoices: today.invoices,
        pendingPurchaseOrders: pendingPOs.n,
      },
      salesTrend,
      categoryStock: categoryStock.map((c) => ({ ...c, value: Math.round(c.value) })),
      topProducts: topProducts.map((t) => ({ ...t, revenue: Math.round(t.revenue) })),
      lowStockAlerts: lowStock,
      forecastSummary,
    });
  });

  // ---------- Categories & suppliers ----------
  app.get("/api/categories", (_req, res) => {
    res.json(
      db
        .prepare(
          `SELECT c.*, COUNT(p.id) AS product_count FROM categories c
           LEFT JOIN products p ON p.category_id = c.id GROUP BY c.id ORDER BY c.name`,
        )
        .all(),
    );
  });
  app.post("/api/categories", (req, res) => {
    const body = parse(categorySchema, req.body);
    try {
      const info = db.prepare("INSERT INTO categories (name, description) VALUES (?, ?)").run(body.name, body.description);
      res.status(201).json(db.prepare("SELECT * FROM categories WHERE id = ?").get(info.lastInsertRowid));
    } catch {
      throw new HttpError(409, "A category with this name already exists");
    }
  });
  app.put("/api/categories/:id", (req, res) => {
    const body = parse(categorySchema, req.body);
    const info = db.prepare("UPDATE categories SET name = ?, description = ? WHERE id = ?").run(body.name, body.description, idParam(req));
    if (info.changes === 0) throw new HttpError(404, "Category not found");
    res.json(db.prepare("SELECT * FROM categories WHERE id = ?").get(idParam(req)));
  });

  const subcategorySchema = z.object({
    categoryId: z.number().int().positive(),
    name: z.string().trim().min(2).max(80),
  });
  const brandSchema = z.object({ name: z.string().trim().min(1).max(80) });

  app.get("/api/subcategories", (req, res) => {
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const rows = db
      .prepare(
        `SELECT sc.*, c.name AS category_name, COUNT(p.id) AS product_count
         FROM subcategories sc JOIN categories c ON c.id = sc.category_id
         LEFT JOIN products p ON p.subcategory_id = sc.id
         ${categoryId ? "WHERE sc.category_id = ?" : ""}
         GROUP BY sc.id ORDER BY c.name, sc.name`,
      )
      .all(...(categoryId ? [categoryId] : [])) as Record<string, unknown>[];
    res.json(rows.map((r) => ({
      id: r.id, categoryId: r.category_id, categoryName: r.category_name,
      name: r.name, productCount: r.product_count,
    })));
  });
  app.post("/api/subcategories", (req, res) => {
    const body = parse(subcategorySchema, req.body);
    if (!db.prepare("SELECT id FROM categories WHERE id = ?").get(body.categoryId))
      throw new HttpError(400, "Selected category does not exist");
    const existing = db
      .prepare("SELECT * FROM subcategories WHERE category_id = ? AND name = ? COLLATE NOCASE")
      .get(body.categoryId, body.name) as Record<string, unknown> | undefined;
    if (existing) {
      res.status(200).json({ id: existing.id, categoryId: existing.category_id, name: existing.name });
      return;
    }
    const info = db.prepare("INSERT INTO subcategories (category_id, name) VALUES (?, ?)").run(body.categoryId, body.name);
    res.status(201).json({ id: Number(info.lastInsertRowid), categoryId: body.categoryId, name: body.name });
  });

  app.get("/api/brands", (_req, res) => {
    const rows = db
      .prepare(
        `SELECT b.*, COUNT(p.id) AS product_count FROM brands b
         LEFT JOIN products p ON p.brand_id = b.id GROUP BY b.id ORDER BY b.name`,
      )
      .all() as Record<string, unknown>[];
    res.json(rows.map((r) => ({ id: r.id, name: r.name, productCount: r.product_count })));
  });
  app.post("/api/brands", (req, res) => {
    const body = parse(brandSchema, req.body);
    const existing = db
      .prepare("SELECT * FROM brands WHERE name = ? COLLATE NOCASE")
      .get(body.name) as Record<string, unknown> | undefined;
    if (existing) {
      res.status(200).json({ id: existing.id, name: existing.name });
      return;
    }
    const info = db.prepare("INSERT INTO brands (name) VALUES (?)").run(body.name);
    res.status(201).json({ id: Number(info.lastInsertRowid), name: body.name });
  });

  const supplierView = (s: Record<string, unknown>) => ({
    id: s.id,
    name: s.name,
    contactPerson: s.contact_person,
    phone: s.phone,
    email: s.email,
    address: s.address,
    leadTimeDays: s.lead_time_days,
    productCount: s.product_count ?? 0,
  });
  app.get("/api/suppliers", (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, COUNT(p.id) AS product_count FROM suppliers s
         LEFT JOIN products p ON p.supplier_id = s.id GROUP BY s.id ORDER BY s.name`,
      )
      .all() as Record<string, unknown>[];
    res.json(rows.map(supplierView));
  });
  app.post("/api/suppliers", (req, res) => {
    const body = parse(supplierSchema, req.body);
    try {
      const info = db
        .prepare("INSERT INTO suppliers (name, contact_person, phone, email, address, lead_time_days) VALUES (?, ?, ?, ?, ?, ?)")
        .run(body.name, body.contactPerson, body.phone, body.email, body.address, body.leadTimeDays);
      res.status(201).json(supplierView(db.prepare("SELECT * FROM suppliers WHERE id = ?").get(info.lastInsertRowid) as Record<string, unknown>));
    } catch {
      throw new HttpError(409, "A supplier with this name already exists");
    }
  });
  app.put("/api/suppliers/:id", (req, res) => {
    const body = parse(supplierSchema, req.body);
    const info = db
      .prepare("UPDATE suppliers SET name=?, contact_person=?, phone=?, email=?, address=?, lead_time_days=? WHERE id=?")
      .run(body.name, body.contactPerson, body.phone, body.email, body.address, body.leadTimeDays, idParam(req));
    if (info.changes === 0) throw new HttpError(404, "Supplier not found");
    res.json(supplierView(db.prepare("SELECT * FROM suppliers WHERE id = ?").get(idParam(req)) as Record<string, unknown>));
  });

  // ---------- Products ----------
  app.get("/api/products", (req, res) => {
    const search = String(req.query.search ?? "").trim();
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const status = String(req.query.status ?? "");
    const sort = String(req.query.sort ?? "name");
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 10) || 10));

    const where: string[] = [];
    const params: unknown[] = [];
    if (search) {
      where.push("(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.crate_barcode LIKE ?)");
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (categoryId) {
      where.push("p.category_id = ?");
      params.push(categoryId);
    }
    if (status === "LOW_STOCK") where.push("p.stock > 0 AND p.stock <= p.reorder_level");
    if (status === "OUT_OF_STOCK") where.push("p.stock = 0");
    if (status === "IN_STOCK") where.push("p.stock > p.reorder_level");
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const orderBy =
      { name: "p.name ASC", stockAsc: "p.stock ASC", stockDesc: "p.stock DESC", valueDesc: "p.stock * p.cost_price DESC", priceDesc: "p.sale_price DESC" }[sort] ??
      "p.name ASC";

    const total = (
      db.prepare(`SELECT COUNT(*) AS n FROM products p ${whereSql}`).get(...params) as { n: number }
    ).n;
    const rows = db
      .prepare(`${PRODUCT_SELECT} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as ProductRow[];
    res.json({ items: rows.map(productView), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  });

  app.post("/api/products", (req, res) => {
    const body = parse(productSchema, req.body);
    const category = db.prepare("SELECT id FROM categories WHERE id = ?").get(body.categoryId);
    if (!category) throw new HttpError(400, "Selected category does not exist");
    if (body.supplierId && !db.prepare("SELECT id FROM suppliers WHERE id = ?").get(body.supplierId))
      throw new HttpError(400, "Selected supplier does not exist");
    let productId: number;
    try {
      const tx = db.transaction(() => {
        const info = db
          .prepare(
            `INSERT INTO products (sku, barcode, name, category_id, subcategory_id, brand_id, supplier_id, cost_price, sale_price, stock, reorder_level, unit, pack_size, crate_barcode, expiry_date)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(body.sku, body.barcode, body.name, body.categoryId, body.subcategoryId ?? null, body.brandId ?? null, body.supplierId ?? null, body.costPrice, body.salePrice, body.stock, body.reorderLevel, body.unit, body.packSize ?? 1, body.crateBarcode ?? "", body.expiryDate ?? null);
        const id = Number(info.lastInsertRowid);
        if (body.stock > 0) {
          db.prepare(
            "INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference) VALUES (?, 'OPENING', ?, ?, 'Opening stock when product was created', 'MANUAL')",
          ).run(id, body.stock, body.stock);
        }
        return id;
      });
      productId = tx();
    } catch (err) {
      if (String(err).includes("UNIQUE")) throw new HttpError(409, "A product with this SKU already exists");
      throw err;
    }
    res.status(201).json(productView(getProduct(db, productId)));
  });

  app.put("/api/products/:id", (req, res) => {
    const id = idParam(req);
    const existing = getProduct(db, id);
    const body = parse(productSchema, req.body);
    try {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE products SET sku=?, barcode=?, name=?, category_id=?, subcategory_id=?, brand_id=?, supplier_id=?, cost_price=?, sale_price=?, reorder_level=?, unit=?, pack_size=?, crate_barcode=?, expiry_date=? WHERE id=?`,
        ).run(body.sku, body.barcode, body.name, body.categoryId, body.subcategoryId ?? null, body.brandId ?? null, body.supplierId ?? null, body.costPrice, body.salePrice, body.reorderLevel, body.unit, body.packSize ?? 1, body.crateBarcode ?? "", body.expiryDate ?? null, id);
        // Stock changes through the edit form are recorded as adjustments so
        // the audit trail always explains the current stock figure.
        if (body.stock !== existing.stock) {
          db.prepare("UPDATE products SET stock = ? WHERE id = ?").run(body.stock, id);
          db.prepare(
            "INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference) VALUES (?, 'ADJUSTMENT', ?, ?, 'Stock corrected from product edit form', 'MANUAL')",
          ).run(id, body.stock - existing.stock, body.stock);
        }
      });
      tx();
    } catch (err) {
      if (String(err).includes("UNIQUE")) throw new HttpError(409, "A product with this SKU already exists");
      throw err;
    }
    res.json(productView(getProduct(db, id)));
  });

  app.delete("/api/products/:id", (req, res) => {
    const id = idParam(req);
    getProduct(db, id);
    const used = db.prepare("SELECT COUNT(*) AS n FROM sale_items WHERE product_id = ?").get(id) as { n: number };
    if (used.n > 0)
      throw new HttpError(409, "This product has sales history and cannot be deleted. Set its stock to zero instead.");
    const tx = db.transaction(() => {
      db.prepare("DELETE FROM stock_movements WHERE product_id = ?").run(id);
      db.prepare("DELETE FROM purchase_order_items WHERE product_id = ?").run(id);
      db.prepare("DELETE FROM products WHERE id = ?").run(id);
    });
    tx();
    res.status(204).end();
  });

  // ---------- Barcode scan & stock-in ----------
  const scanStockInSchema = z.object({
    productId: z.number().int().positive().optional(),
    barcode: z.string().trim().min(1).max(60).optional(),
    mode: z.enum(["UNITS", "CRATES"]).default("UNITS"),
    quantity: z.number().int().min(0).optional(),
    crates: z.number().int().min(0).optional(),
    looseUnits: z.number().int().min(0).optional().default(0),
  });

  app.get("/api/products/barcode/:code", (req, res) => {
    const code = String(req.params.code).trim();
    const row = db
      .prepare(`${PRODUCT_SELECT} WHERE p.barcode = ? OR p.crate_barcode = ?`)
      .get(code, code) as ProductRow | undefined;
    if (!row) {
      res.json({ found: false, barcode: code, product: null, matchType: null });
      return;
    }
    res.json({
      found: true,
      barcode: code,
      matchType: row.crate_barcode === code && row.barcode !== code ? "CRATE" : "UNIT",
      product: productView(row),
    });
  });

  app.post("/api/scan/stock-in", (req, res) => {
    const body = parse(scanStockInSchema, req.body);
    let product: ProductRow;
    if (body.productId) {
      product = getProduct(db, body.productId);
    } else if (body.barcode) {
      const row = db
        .prepare(`${PRODUCT_SELECT} WHERE p.barcode = ? OR p.crate_barcode = ?`)
        .get(body.barcode, body.barcode) as ProductRow | undefined;
      if (!row) throw new HttpError(404, `No product found for barcode ${body.barcode}. Add the product first, then scan again.`);
      product = row;
    } else {
      throw new HttpError(400, "Provide a productId or a barcode");
    }

    let units: number;
    let reason: string;
    if (body.mode === "CRATES") {
      const crates = body.crates ?? 0;
      const loose = body.looseUnits ?? 0;
      units = crateUnits(crates, product.pack_size ?? 1, loose);
      reason = `Crate scan stock-in: ${crates} crate(s) x ${product.pack_size ?? 1} + ${loose} loose`;
    } else {
      units = body.quantity ?? 0;
      reason = "Scan stock-in";
    }
    if (units <= 0) throw new HttpError(400, "Quantity to add must be at least 1");

    const newStock = product.stock + units;
    const tx = db.transaction(() => {
      db.prepare("UPDATE products SET stock = ? WHERE id = ?").run(newStock, product.id);
      const info = db
        .prepare(
          "INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference) VALUES (?, 'IN', ?, ?, ?, 'SCAN')",
        )
        .run(product.id, units, newStock, reason);
      return Number(info.lastInsertRowid);
    });
    const movementId = tx();
    res.status(201).json({
      movementId,
      unitsAdded: units,
      previousStock: product.stock,
      product: productView(getProduct(db, product.id)),
    });
  });

  // ---------- AI product photo identification ----------
  // Optional server-side vision API: set VISION_API_URL + VISION_API_KEY to a
  // vision service that accepts { imageDataUrl } and returns
  // { suggestions: [{ productName, categoryName, subcategoryName, brandName, confidence }] }.
  // Without a key the app uses the on-device MobileNet + OCR path in the browser.
  app.post("/api/scan/identify", async (req, res) => {
    const body = parse(z.object({ imageDataUrl: z.string().min(1) }), req.body);
    const validation = validateImageDataUrl(body.imageDataUrl);
    if (!validation.ok) throw new HttpError(400, validation.error);
    const url = process.env.VISION_API_URL;
    const key = process.env.VISION_API_KEY;
    if (!url || !key) {
      res.json({ configured: false, suggestions: [] });
      return;
    }
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ imageDataUrl: body.imageDataUrl }),
      });
      if (!response.ok) throw new Error(`Vision API returned ${response.status}`);
      const data = (await response.json()) as { suggestions?: unknown[] };
      const suggestions = (Array.isArray(data.suggestions) ? data.suggestions : [])
        .filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
        .map((x) => ({
          productName: String(x.productName ?? "Identified product"),
          categoryName: String(x.categoryName ?? "Groceries & Staples"),
          subcategoryName: String(x.subcategoryName ?? "Sugar & Essentials"),
          brandName: x.brandName ? String(x.brandName) : null,
          confidence: Math.min(1, Math.max(0, Number(x.confidence ?? 0.5))),
          source: "vision-api",
          evidence: "server vision API",
        }));
      res.json({ configured: true, suggestions });
    } catch (err) {
      throw new HttpError(502, `Vision API identification failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  });

  app.post("/api/products/:id/image", (req, res) => {
    const id = idParam(req);
    getProduct(db, id);
    const body = parse(z.object({ imageDataUrl: z.string().min(1) }), req.body);
    const validation = validateImageDataUrl(body.imageDataUrl);
    if (!validation.ok) throw new HttpError(400, validation.error);
    const extension = validation.mime === "image/png" ? "png" : validation.mime === "image/webp" ? "webp" : "jpg";
    const imagesDir = path.resolve(process.cwd(), "data", "images");
    fs.mkdirSync(imagesDir, { recursive: true });
    const filename = `product-${id}.${extension}`;
    const base64 = body.imageDataUrl.split(",")[1];
    fs.writeFileSync(path.join(imagesDir, filename), Buffer.from(base64, "base64"));
    const imageUrl = `/images/${filename}`;
    db.prepare("UPDATE products SET image_url = ? WHERE id = ?").run(imageUrl, id);
    res.json({ imageUrl, product: productView(getProduct(db, id)) });
  });

  // ---------- Stock movements ----------
  app.get("/api/stock-movements", (req, res) => {
    const productId = req.query.productId ? Number(req.query.productId) : null;
    const rows = db
      .prepare(
        `SELECT m.*, p.name AS product_name, p.sku FROM stock_movements m
         JOIN products p ON p.id = m.product_id
         ${productId ? "WHERE m.product_id = ?" : ""}
         ORDER BY m.id DESC LIMIT 200`,
      )
      .all(...(productId ? [productId] : [])) as Record<string, unknown>[];
    res.json(
      rows.map((m) => ({
        id: m.id,
        productId: m.product_id,
        productName: m.product_name,
        sku: m.sku,
        type: m.type,
        quantityChange: m.quantity_change,
        stockAfter: m.stock_after,
        reason: m.reason,
        reference: m.reference,
        createdAt: m.created_at,
      })),
    );
  });

  app.post("/api/stock-movements", (req, res) => {
    const body = parse(movementSchema, req.body);
    const product = getProduct(db, body.productId);
    const change =
      body.type === "IN" ? Math.abs(body.quantity) : body.type === "OUT" ? -Math.abs(body.quantity) : body.quantity;
    const newStock = product.stock + change;
    if (newStock < 0)
      throw new HttpError(400, `Cannot remove ${Math.abs(change)} units — only ${product.stock} in stock. Stock cannot go below zero.`);
    const tx = db.transaction(() => {
      db.prepare("UPDATE products SET stock = ? WHERE id = ?").run(newStock, product.id);
      const info = db
        .prepare(
          "INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference) VALUES (?, ?, ?, ?, ?, 'MANUAL')",
        )
        .run(product.id, body.type, change, newStock, body.reason || (body.type === "IN" ? "Stock received manually" : body.type === "OUT" ? "Stock removed manually" : "Manual stock adjustment"));
      return Number(info.lastInsertRowid);
    });
    const movementId = tx();
    res.status(201).json({ id: movementId, product: productView(getProduct(db, product.id)) });
  });

  // ---------- Sales / POS ----------
  const saleView = (saleId: number) => {
    const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId) as Record<string, unknown> | undefined;
    if (!sale) throw new HttpError(404, "Sale not found");
    const items = db
      .prepare(
        `SELECT si.*, p.name AS product_name, p.sku, p.unit FROM sale_items si
         JOIN products p ON p.id = si.product_id WHERE si.sale_id = ?`,
      )
      .all(saleId) as Record<string, unknown>[];
    return {
      id: sale.id,
      invoiceNo: sale.invoice_no,
      customerName: sale.customer_name,
      subtotal: sale.subtotal,
      discount: sale.discount,
      total: sale.total,
      createdAt: sale.created_at,
      items: items.map((i) => ({
        productId: i.product_id,
        productName: i.product_name,
        sku: i.sku,
        unit: i.unit,
        quantity: i.quantity,
        unitPrice: i.unit_price,
        lineTotal: i.line_total,
      })),
    };
  };

  app.get("/api/sales", (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, COUNT(si.id) AS item_lines, COALESCE(SUM(si.quantity),0) AS units
         FROM sales s LEFT JOIN sale_items si ON si.sale_id = s.id
         GROUP BY s.id ORDER BY s.id DESC LIMIT 100`,
      )
      .all() as Record<string, unknown>[];
    res.json(
      rows.map((s) => ({
        id: s.id,
        invoiceNo: s.invoice_no,
        customerName: s.customer_name,
        subtotal: s.subtotal,
        discount: s.discount,
        total: s.total,
        createdAt: s.created_at,
        itemLines: s.item_lines,
        units: s.units,
      })),
    );
  });
  app.get("/api/sales/:id", (req, res) => res.json(saleView(idParam(req))));

  app.post("/api/sales", (req, res) => {
    const body = parse(saleSchema, req.body);
    // Merge duplicate product lines so stock checks see the true total.
    const merged = new Map<number, number>();
    for (const item of body.items) merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);

    const tx = db.transaction(() => {
      const lines: { product: ProductRow; quantity: number; lineTotal: number }[] = [];
      let subtotal = 0;
      for (const [productId, quantity] of merged) {
        const product = getProduct(db, productId);
        if (quantity > product.stock)
          throw new HttpError(400, `Not enough stock for "${product.name}": requested ${quantity}, only ${product.stock} available.`);
        const lineTotal = quantity * product.sale_price;
        subtotal += lineTotal;
        lines.push({ product, quantity, lineTotal });
      }
      const discount = body.discount ?? 0;
      if (discount > subtotal) throw new HttpError(400, "Discount cannot be more than the subtotal");
      const invoiceNo = nextNumber(db, "sales", "invoice_no", "INV", 1000);
      const info = db
        .prepare("INSERT INTO sales (invoice_no, customer_name, subtotal, discount, total) VALUES (?, ?, ?, ?, ?)")
        .run(invoiceNo, body.customerName || "Walk-in customer", subtotal, discount, subtotal - discount);
      const saleId = Number(info.lastInsertRowid);
      for (const line of lines) {
        const newStock = line.product.stock - line.quantity;
        db.prepare("UPDATE products SET stock = ? WHERE id = ?").run(newStock, line.product.id);
        db.prepare("INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?)").run(
          saleId, line.product.id, line.quantity, line.product.sale_price, line.lineTotal,
        );
        db.prepare(
          "INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference) VALUES (?, 'SALE', ?, ?, ?, ?)",
        ).run(line.product.id, -line.quantity, newStock, `Sold on invoice ${invoiceNo}`, invoiceNo);
      }
      return saleId;
    });
    // The whole sale is one transaction: either every line decrements stock
    // and the invoice is written, or nothing changes at all.
    res.status(201).json(saleView(tx()));
  });

  // ---------- Purchase orders ----------
  const poView = (poId: number) => {
    const po = db
      .prepare(
        `SELECT po.*, s.name AS supplier_name FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`,
      )
      .get(poId) as Record<string, unknown> | undefined;
    if (!po) throw new HttpError(404, "Purchase order not found");
    const items = db
      .prepare(
        `SELECT poi.*, p.name AS product_name, p.sku, p.unit FROM purchase_order_items poi
         JOIN products p ON p.id = poi.product_id WHERE poi.purchase_order_id = ?`,
      )
      .all(poId) as Record<string, unknown>[];
    return {
      id: po.id,
      poNo: po.po_no,
      supplierId: po.supplier_id,
      supplierName: po.supplier_name,
      status: po.status,
      total: po.total,
      createdAt: po.created_at,
      receivedAt: po.received_at,
      items: items.map((i) => ({
        productId: i.product_id,
        productName: i.product_name,
        sku: i.sku,
        unit: i.unit,
        quantity: i.quantity,
        unitCost: i.unit_cost,
        lineTotal: i.line_total,
      })),
    };
  };

  app.get("/api/purchase-orders", (_req, res) => {
    const rows = db.prepare("SELECT id FROM purchase_orders ORDER BY id DESC LIMIT 100").all() as { id: number }[];
    res.json(rows.map((r) => poView(r.id)));
  });

  app.post("/api/purchase-orders", (req, res) => {
    const body = parse(poSchema, req.body);
    if (!db.prepare("SELECT id FROM suppliers WHERE id = ?").get(body.supplierId))
      throw new HttpError(400, "Selected supplier does not exist");
    const tx = db.transaction(() => {
      let total = 0;
      const lines = body.items.map((item) => {
        const product = getProduct(db, item.productId);
        const unitCost = item.unitCost ?? product.cost_price;
        total += unitCost * item.quantity;
        return { ...item, unitCost };
      });
      const poNo = nextNumber(db, "purchase_orders", "po_no", "PO", 2000);
      const info = db
        .prepare("INSERT INTO purchase_orders (po_no, supplier_id, status, total) VALUES (?, ?, ?, ?)")
        .run(poNo, body.supplierId, body.status, total);
      const poId = Number(info.lastInsertRowid);
      for (const line of lines) {
        db.prepare(
          "INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)",
        ).run(poId, line.productId, line.quantity, line.unitCost, line.unitCost * line.quantity);
      }
      return poId;
    });
    res.status(201).json(poView(tx()));
  });

  app.post("/api/purchase-orders/:id/receive", (req, res) => {
    const id = idParam(req);
    const po = poView(id);
    if (po.status === "RECEIVED") throw new HttpError(409, "This purchase order has already been received");
    if (po.status === "CANCELLED") throw new HttpError(409, "A cancelled purchase order cannot be received");
    const tx = db.transaction(() => {
      for (const item of po.items) {
        const product = getProduct(db, item.productId as number);
        const newStock = product.stock + (item.quantity as number);
        db.prepare("UPDATE products SET stock = ? WHERE id = ?").run(newStock, product.id);
        db.prepare(
          "INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference) VALUES (?, 'PURCHASE', ?, ?, ?, ?)",
        ).run(product.id, item.quantity, newStock, `Received against ${po.poNo}`, po.poNo);
      }
      db.prepare("UPDATE purchase_orders SET status = 'RECEIVED', received_at = datetime('now') WHERE id = ?").run(id);
    });
    tx();
    res.json(poView(id));
  });

  app.post("/api/purchase-orders/:id/cancel", (req, res) => {
    const id = idParam(req);
    const po = poView(id);
    if (po.status === "RECEIVED") throw new HttpError(409, "A received purchase order cannot be cancelled");
    db.prepare("UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = ?").run(id);
    res.json(poView(id));
  });

  // ---------- Demand optimization ----------
  app.get("/api/demand", (_req, res) => {
    const items = demandForAll(db).sort((a, b) => {
      const rank = { OUT_OF_STOCK: 0, SHORTAGE_RISK: 1, OVERSTOCK: 2, HEALTHY: 3 } as const;
      return rank[a.risk] - rank[b.risk] || b.suggestedOrderQuantity - a.suggestedOrderQuantity;
    });
    res.json({
      method: {
        forecast: "Exponential smoothing (alpha = 0.3) over the last 90 days of sales",
        safetyStock: "1.65 x demand standard deviation x sqrt(supplier lead time)  (~95% service level)",
        reorderPoint: "Forecast daily demand x lead time + safety stock",
        suggestedOrder: "Enough to cover lead time + 7-day review period plus safety stock, minus current stock",
        eoq: "sqrt(2 x annual demand x Rs 500 ordering cost / (25% of unit cost))",
      },
      summary: {
        outOfStock: items.filter((i) => i.risk === "OUT_OF_STOCK").length,
        shortageRisk: items.filter((i) => i.risk === "SHORTAGE_RISK").length,
        overstock: items.filter((i) => i.risk === "OVERSTOCK").length,
        healthy: items.filter((i) => i.risk === "HEALTHY").length,
        suggestedOrderValue: Math.round(items.reduce((s, i) => s + i.suggestedOrderQuantity * i.product.costPrice, 0)),
      },
      items,
    });
  });

  // ---------- Reports ----------
  app.get("/api/reports/inventory", (_req, res) => {
    const rows = db.prepare(`${PRODUCT_SELECT} ORDER BY p.name`).all() as ProductRow[];
    const items = rows.map(productView);
    res.json({
      totalProducts: items.length,
      totalUnits: items.reduce((s, i) => s + i.stock, 0),
      totalCostValue: items.reduce((s, i) => s + i.stockValue, 0),
      totalSaleValue: Math.round(items.reduce((s, i) => s + i.stock * i.salePrice, 0)),
      items,
    });
  });

  app.get("/api/reports/sales", (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30) || 30));
    const byDay = db
      .prepare(
        `SELECT DATE(created_at) AS day, COUNT(*) AS invoices, SUM(total) AS revenue, SUM(discount) AS discount
         FROM sales WHERE DATE(created_at) >= DATE('now', ?) GROUP BY DATE(created_at) ORDER BY day`,
      )
      .all(`-${days - 1} days`) as Record<string, unknown>[];
    const byCategory = db
      .prepare(
        `SELECT c.name AS category, SUM(si.quantity) AS units, SUM(si.line_total) AS revenue
         FROM sale_items si JOIN products p ON p.id = si.product_id
         JOIN categories c ON c.id = p.category_id JOIN sales s ON s.id = si.sale_id
         WHERE DATE(s.created_at) >= DATE('now', ?) GROUP BY c.id ORDER BY revenue DESC`,
      )
      .all(`-${days - 1} days`) as Record<string, unknown>[];
    res.json({
      days,
      totalRevenue: Math.round(byDay.reduce((s, r) => s + Number(r.revenue ?? 0), 0)),
      totalInvoices: byDay.reduce((s, r) => s + Number(r.invoices ?? 0), 0),
      byDay: byDay.map((r) => ({ day: r.day, invoices: r.invoices, revenue: Math.round(Number(r.revenue ?? 0)) })),
      byCategory: byCategory.map((r) => ({ category: r.category, units: r.units, revenue: Math.round(Number(r.revenue ?? 0)) })),
    });
  });

  const csvResponse = (res: Response, filename: string, csv: string) => {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(csv);
  };

  app.get("/api/reports/inventory.csv", (_req, res) => {
    const rows = (db.prepare(`${PRODUCT_SELECT} ORDER BY p.name`).all() as ProductRow[]).map(productView);
    csvResponse(
      res,
      "inventory-valuation.csv",
      toCsv(
        ["SKU", "Product", "Category", "Subcategory", "Brand", "Supplier", "Barcode", "Crate Barcode", "Pack Size", "Stock", "Unit", "Cost Price (PKR)", "Sale Price (PKR)", "Stock Value (PKR)", "Status", "Expiry"],
        rows.map((r) => [r.sku, r.name, r.categoryName, r.subcategoryName, r.brandName, r.supplierName, r.barcode, r.crateBarcode, r.packSize, r.stock, r.unit, r.costPrice, r.salePrice, r.stockValue, r.status, r.expiryDate]),
      ),
    );
  });

  app.get("/api/reports/low-stock.csv", (_req, res) => {
    const rows = (
      db.prepare(`${PRODUCT_SELECT} WHERE p.stock <= p.reorder_level ORDER BY p.stock`).all() as ProductRow[]
    ).map(productView);
    csvResponse(
      res,
      "low-stock.csv",
      toCsv(
        ["SKU", "Product", "Category", "Supplier", "Stock", "Reorder Level", "Unit", "Status"],
        rows.map((r) => [r.sku, r.name, r.categoryName, r.supplierName, r.stock, r.reorderLevel, r.unit, r.status]),
      ),
    );
  });

  app.get("/api/reports/sales.csv", (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30) || 30));
    const rows = db
      .prepare(
        `SELECT s.invoice_no, s.created_at, s.customer_name, p.sku, p.name AS product, si.quantity, si.unit_price, si.line_total
         FROM sales s JOIN sale_items si ON si.sale_id = s.id JOIN products p ON p.id = si.product_id
         WHERE DATE(s.created_at) >= DATE('now', ?) ORDER BY s.created_at DESC`,
      )
      .all(`-${days - 1} days`) as Record<string, unknown>[];
    csvResponse(
      res,
      `sales-last-${days}-days.csv`,
      toCsv(
        ["Invoice", "Date", "Customer", "SKU", "Product", "Quantity", "Unit Price (PKR)", "Line Total (PKR)"],
        rows.map((r) => [r.invoice_no as string, r.created_at as string, r.customer_name as string, r.sku as string, r.product as string, r.quantity as number, r.unit_price as number, r.line_total as number]),
      ),
    );
  });

  app.get("/api/reports/demand.csv", (_req, res) => {
    const items = demandForAll(db);
    csvResponse(
      res,
      "demand-optimization.csv",
      toCsv(
        ["SKU", "Product", "Stock", "Avg Daily Demand", "Forecast Daily Demand", "Safety Stock", "Reorder Point", "EOQ", "Suggested Order Qty", "Days Of Stock Left", "Risk"],
        items.map((i) => [i.product.sku, i.product.name, i.product.stock, i.averageDailyDemand, i.forecastDailyDemand, i.safetyStock, i.reorderPoint, i.economicOrderQuantity, i.suggestedOrderQuantity, i.daysOfStockLeft, i.risk]),
      ),
    );
  });

  app.use("/api", (_req, _res, next) => next(new HttpError(404, "API endpoint not found")));

  // Product photos captured by AI scan (validated uploads only).
  app.use("/images", express.static(path.resolve(process.cwd(), "data", "images")));
  // Locally served OCR assets (from npm packages) so packaging-text reading
  // works without a CDN at runtime.
  app.use("/vendor/tesseract", express.static(path.resolve(process.cwd(), "node_modules", "tesseract.js", "dist")));
  app.use("/vendor/tesseract-core", express.static(path.resolve(process.cwd(), "node_modules", "tesseract.js-core")));
  app.use("/vendor/tessdata", express.static(path.resolve(process.cwd(), "node_modules", "@tesseract.js-data", "eng", "4.0.0")));
  // Optional locally downloaded MobileNet weights (npm run setup:models).
  app.use("/models", express.static(path.resolve(process.cwd(), "data", "models")));

  // Serve the built frontend in production (npm run build && npm start).
  const distDir = path.resolve(process.cwd(), "dist");
  if (fs.existsSync(path.join(distDir, "index.html"))) {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => res.sendFile(path.join(distDir, "index.html")));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server. Please try again." });
  });

  return app;
}
