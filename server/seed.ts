import type { DB } from "./db.js";

/** Deterministic RNG so every fresh install gets the same demo history. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATEGORIES: [string, string][] = [
  ["Groceries & Staples", "Atta, rice, sugar, pulses and cooking essentials"],
  ["Dairy & Bakery", "Milk, yogurt, bread and eggs"],
  ["Beverages", "Tea, coffee and cold drinks"],
  ["Snacks & Confectionery", "Biscuits, chips and sweets"],
  ["Household & Cleaning", "Soap, detergent and cleaning supplies"],
  ["Personal Care", "Shampoo, toothpaste and toiletries"],
];

const SUPPLIERS: [string, string, string, number][] = [
  // name, contact, phone, lead time days
  ["Punjab Cash & Carry, Rawalpindi", "Malik Aslam", "0300-5123456", 2],
  ["Islamabad Wholesale Traders", "Ch. Naveed", "0333-5550142", 3],
  ["Al-Noor Distributors, Murree Road", "Haji Ramzan", "0321-9876543", 2],
  ["Fresh Dairy Suppliers", "Sardar Iqbal", "0345-1122334", 1],
  ["Metro Wholesale, Islamabad", "Orders Desk", "051-111222333", 4],
  ["Karachi General Trading Co.", "Imran Sheikh", "0301-2345678", 5],
];

interface SeedProduct {
  sku: string;
  name: string;
  category: number; // 1-based index into CATEGORIES
  supplier: number; // 1-based index into SUPPLIERS
  cost: number;
  price: number;
  stock: number;
  reorder: number;
  unit: string;
  baseDailyDemand: number;
  expiryDays?: number;
}

const PRODUCTS: SeedProduct[] = [
  { sku: "GR-001", name: "Atta (Whole Wheat Flour) 10kg", category: 1, supplier: 1, cost: 1450, price: 1600, stock: 42, reorder: 15, unit: "bag", baseDailyDemand: 4 },
  { sku: "GR-002", name: "Basmati Rice 5kg", category: 1, supplier: 1, cost: 1750, price: 1950, stock: 28, reorder: 10, unit: "bag", baseDailyDemand: 2.4 },
  { sku: "GR-003", name: "Sugar 1kg", category: 1, supplier: 2, cost: 145, price: 165, stock: 120, reorder: 40, unit: "kg", baseDailyDemand: 9 },
  { sku: "GR-004", name: "Cooking Oil 1L (Dalda)", category: 1, supplier: 2, cost: 520, price: 575, stock: 18, reorder: 20, unit: "bottle", baseDailyDemand: 3.2 },
  { sku: "GR-005", name: "Daal Chana 1kg", category: 1, supplier: 1, cost: 290, price: 330, stock: 55, reorder: 15, unit: "kg", baseDailyDemand: 2 },
  { sku: "GR-006", name: "Salt 800g (National)", category: 1, supplier: 3, cost: 55, price: 70, stock: 200, reorder: 30, unit: "pack", baseDailyDemand: 1.2 },
  { sku: "DB-001", name: "Fresh Milk 1L", category: 2, supplier: 4, cost: 190, price: 220, stock: 24, reorder: 20, unit: "litre", baseDailyDemand: 11, expiryDays: 2 },
  { sku: "DB-002", name: "Yogurt (Dahi) 400g", category: 2, supplier: 4, cost: 130, price: 160, stock: 16, reorder: 12, unit: "cup", baseDailyDemand: 5, expiryDays: 4 },
  { sku: "DB-003", name: "White Bread Large", category: 2, supplier: 4, cost: 110, price: 140, stock: 0, reorder: 10, unit: "loaf", baseDailyDemand: 6, expiryDays: 3 },
  { sku: "DB-004", name: "Eggs (Dozen)", category: 2, supplier: 4, cost: 340, price: 400, stock: 30, reorder: 12, unit: "dozen", baseDailyDemand: 4.5, expiryDays: 12 },
  { sku: "BV-001", name: "Tapal Danedar Tea 950g", category: 3, supplier: 3, cost: 1150, price: 1290, stock: 22, reorder: 8, unit: "pack", baseDailyDemand: 1.6 },
  { sku: "BV-002", name: "Nescafe Classic 200g", category: 3, supplier: 5, cost: 980, price: 1100, stock: 9, reorder: 6, unit: "jar", baseDailyDemand: 0.7 },
  { sku: "BV-003", name: "Coca-Cola 1.5L", category: 3, supplier: 3, cost: 150, price: 180, stock: 64, reorder: 24, unit: "bottle", baseDailyDemand: 7 },
  { sku: "BV-004", name: "Nestle Pure Life Water 1.5L", category: 3, supplier: 3, cost: 75, price: 100, stock: 96, reorder: 36, unit: "bottle", baseDailyDemand: 8 },
  { sku: "SN-001", name: "Sooper Biscuits Family Pack", category: 4, supplier: 3, cost: 180, price: 220, stock: 48, reorder: 18, unit: "pack", baseDailyDemand: 5 },
  { sku: "SN-002", name: "Lays Chips Masala (Large)", category: 4, supplier: 3, cost: 85, price: 100, stock: 35, reorder: 30, unit: "pack", baseDailyDemand: 9 },
  { sku: "SN-003", name: "Candyland Éclairs Jar", category: 4, supplier: 6, cost: 420, price: 500, stock: 140, reorder: 10, unit: "jar", baseDailyDemand: 0.4 },
  { sku: "HC-001", name: "Surf Excel 1kg", category: 5, supplier: 5, cost: 430, price: 490, stock: 26, reorder: 10, unit: "pack", baseDailyDemand: 2.2 },
  { sku: "HC-002", name: "Lifebuoy Soap 128g", category: 5, supplier: 5, cost: 95, price: 120, stock: 110, reorder: 36, unit: "pcs", baseDailyDemand: 6 },
  { sku: "HC-003", name: "Vim Dishwash Bar", category: 5, supplier: 5, cost: 60, price: 80, stock: 7, reorder: 24, unit: "pcs", baseDailyDemand: 3.5 },
  { sku: "HC-004", name: "Harpic Toilet Cleaner 500ml", category: 5, supplier: 6, cost: 260, price: 310, stock: 19, reorder: 8, unit: "bottle", baseDailyDemand: 1.1 },
  { sku: "PC-001", name: "Sunsilk Shampoo 340ml", category: 6, supplier: 6, cost: 520, price: 600, stock: 14, reorder: 8, unit: "bottle", baseDailyDemand: 1.3 },
  { sku: "PC-002", name: "Colgate Toothpaste 150g", category: 6, supplier: 5, cost: 210, price: 250, stock: 44, reorder: 16, unit: "tube", baseDailyDemand: 2.8 },
  { sku: "PC-003", name: "Dettol Antiseptic 250ml", category: 6, supplier: 6, cost: 300, price: 350, stock: 260, reorder: 10, unit: "bottle", baseDailyDemand: 0.5 },
  { sku: "GR-007", name: "Red Chilli Powder 200g (National)", category: 1, supplier: 3, cost: 240, price: 290, stock: 38, reorder: 12, unit: "pack", baseDailyDemand: 1.8 },
  { sku: "GR-008", name: "Ghee 1kg (Sufi)", category: 1, supplier: 2, cost: 560, price: 630, stock: 12, reorder: 14, unit: "pack", baseDailyDemand: 2.6 },
  { sku: "SN-004", name: "Kurkure Chutney Chaska", category: 4, supplier: 3, cost: 55, price: 70, stock: 80, reorder: 40, unit: "pack", baseDailyDemand: 10 },
  { sku: "BV-005", name: "Rooh Afza 800ml", category: 3, supplier: 6, cost: 330, price: 390, stock: 21, reorder: 10, unit: "bottle", baseDailyDemand: 1.4 },
  { sku: "BV-006", name: "Pepsi 1.5L", category: 3, supplier: 3, cost: 145, price: 175, stock: 48, reorder: 24, unit: "bottle", baseDailyDemand: 6.5 },
];

// Subcategories per category (1-based category index -> names).
const SUBCATEGORIES: Record<number, string[]> = {
  1: ["Flour & Rice", "Sugar & Essentials", "Pulses", "Cooking Oil & Ghee", "Spices"],
  2: ["Milk & Yogurt", "Bakery", "Eggs"],
  3: ["Cold Drinks", "Tea & Coffee", "Water", "Syrups"],
  4: ["Biscuits", "Chips", "Sweets"],
  5: ["Laundry", "Soap & Dishwash", "Cleaning"],
  6: ["Hair Care", "Oral Care", "Antiseptic"],
};

const BRANDS = [
  "Local / Unbranded", "National", "Dalda", "Tapal", "Nescafé", "Coca-Cola",
  "Pepsi", "Nestlé", "Peek Freans", "Lay's", "Candyland", "Unilever",
  "Lifebuoy", "Vim", "Harpic", "Sunsilk", "Colgate", "Dettol", "Sufi",
  "Kurkure", "Hamdard",
];

// sku -> [subcategory name, brand name, units per crate/pack, barcode override, crate barcode]
const PRODUCT_META: Record<string, [string, string, number, string?, string?]> = {
  "GR-001": ["Flour & Rice", "Local / Unbranded", 1],
  "GR-002": ["Flour & Rice", "Local / Unbranded", 1],
  "GR-003": ["Sugar & Essentials", "Local / Unbranded", 20],
  "GR-004": ["Cooking Oil & Ghee", "Dalda", 12],
  "GR-005": ["Pulses", "Local / Unbranded", 10],
  "GR-006": ["Sugar & Essentials", "National", 24],
  "DB-001": ["Milk & Yogurt", "Local / Unbranded", 12],
  "DB-002": ["Milk & Yogurt", "Local / Unbranded", 12],
  "DB-003": ["Bakery", "Local / Unbranded", 10],
  "DB-004": ["Eggs", "Local / Unbranded", 15],
  "BV-001": ["Tea & Coffee", "Tapal", 12, "8964000023456"],
  "BV-002": ["Tea & Coffee", "Nescafé", 12],
  "BV-003": ["Cold Drinks", "Coca-Cola", 24, "5449000000996", "5449000001009"],
  "BV-004": ["Water", "Nestlé", 24],
  "SN-001": ["Biscuits", "Peek Freans", 24],
  "SN-002": ["Chips", "Lay's", 36, "8964000012345"],
  "SN-003": ["Sweets", "Candyland", 6],
  "HC-001": ["Laundry", "Unilever", 12],
  "HC-002": ["Soap & Dishwash", "Lifebuoy", 48],
  "HC-003": ["Soap & Dishwash", "Vim", 48],
  "HC-004": ["Cleaning", "Harpic", 12],
  "PC-001": ["Hair Care", "Sunsilk", 12],
  "PC-002": ["Oral Care", "Colgate", 24],
  "PC-003": ["Antiseptic", "Dettol", 12],
  "GR-007": ["Spices", "National", 24],
  "GR-008": ["Cooking Oil & Ghee", "Sufi", 12],
  "SN-004": ["Chips", "Kurkure", 36],
  "BV-005": ["Syrups", "Hamdard", 12],
  "BV-006": ["Cold Drinks", "Pepsi", 24, "4060800101234", "4060800101241"],
};

const HISTORY_DAYS = 90;

function isoDaysAgo(daysAgo: number, hour = 12): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString().slice(0, 19).replace("T", " ");
}

function dateOnlyDaysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isSeeded(db: DB): boolean {
  const row = db.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number };
  return row.n > 0;
}

export function seedDatabase(db: DB): void {
  if (isSeeded(db)) return;
  const rand = mulberry32(20261221);

  const insertCategory = db.prepare("INSERT INTO categories (name, description) VALUES (?, ?)");
  const insertSupplier = db.prepare(
    "INSERT INTO suppliers (name, contact_person, phone, lead_time_days) VALUES (?, ?, ?, ?)",
  );
  const insertSubcategory = db.prepare(
    "INSERT INTO subcategories (category_id, name) VALUES (?, ?)",
  );
  const insertBrand = db.prepare("INSERT INTO brands (name) VALUES (?)");
  const insertProduct = db.prepare(
    `INSERT INTO products (sku, barcode, name, category_id, subcategory_id, brand_id, supplier_id, cost_price, sale_price, stock, reorder_level, unit, pack_size, crate_barcode, expiry_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertMovement = db.prepare(
    `INSERT INTO stock_movements (product_id, type, quantity_change, stock_after, reason, reference, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertSale = db.prepare(
    "INSERT INTO sales (invoice_no, customer_name, subtotal, discount, total, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const insertSaleItem = db.prepare(
    "INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?)",
  );

  const run = db.transaction(() => {
    for (const [name, description] of CATEGORIES) insertCategory.run(name, description);
    const subcategoryIds = new Map<string, number>();
    for (const [categoryId, names] of Object.entries(SUBCATEGORIES)) {
      for (const name of names) {
        const info = insertSubcategory.run(Number(categoryId), name);
        subcategoryIds.set(`${categoryId}:${name}`, Number(info.lastInsertRowid));
      }
    }
    const brandIds = new Map<string, number>();
    for (const name of BRANDS) {
      const info = insertBrand.run(name);
      brandIds.set(name, Number(info.lastInsertRowid));
    }
    for (const [name, contact, phone, lead] of SUPPLIERS)
      insertSupplier.run(name, contact, phone, lead);

    const productIds: number[] = [];
    PRODUCTS.forEach((p, i) => {
      const meta = PRODUCT_META[p.sku] ?? ["", "Local / Unbranded", 1];
      const info = insertProduct.run(
        p.sku,
        meta[3] ?? `8964000${String(100000 + i * 37).slice(0, 6)}`,
        p.name,
        p.category,
        subcategoryIds.get(`${p.category}:${meta[0]}`) ?? null,
        brandIds.get(meta[1]) ?? null,
        p.supplier,
        p.cost,
        p.price,
        p.stock,
        p.reorder,
        p.unit,
        meta[2],
        meta[4] ?? "",
        p.expiryDays ? dateOnlyDaysFromNow(p.expiryDays) : null,
      );
      productIds.push(Number(info.lastInsertRowid));
    });

    // Generate 90 days of sales history. Each product-day quantity follows
    // its base demand with weekly seasonality, a gentle upward trend and
    // deterministic noise, so forecasts have a real signal to work with.
    interface DaySale { productIndex: number; quantity: number }
    const soldTotals = new Array(PRODUCTS.length).fill(0) as number[];
    let invoiceSeq = 1000;

    for (let daysAgo = HISTORY_DAYS - 1; daysAgo >= 0; daysAgo--) {
      const date = new Date();
      date.setDate(date.getDate() - daysAgo);
      const weekendFactor = [0, 6].includes(date.getDay()) ? 1.35 : 1;
      const trendFactor = 1 + ((HISTORY_DAYS - daysAgo) / HISTORY_DAYS) * 0.18;
      const todaysItems: DaySale[] = [];

      PRODUCTS.forEach((p, i) => {
        const expected = p.baseDailyDemand * weekendFactor * trendFactor;
        const noise = 0.55 + rand() * 0.95;
        const quantity = Math.max(0, Math.round(expected * noise));
        if (quantity > 0) {
          todaysItems.push({ productIndex: i, quantity });
          soldTotals[i] += quantity;
        }
      });

      // Group the day's items into a handful of customer invoices.
      const invoiceCount = 4 + Math.floor(rand() * 4);
      const buckets: DaySale[][] = Array.from({ length: invoiceCount }, () => []);
      todaysItems.forEach((item, i) => buckets[i % invoiceCount].push(item));

      for (const bucket of buckets) {
        if (bucket.length === 0) continue;
        invoiceSeq += 1;
        const subtotal = bucket.reduce(
          (sum, item) => sum + item.quantity * PRODUCTS[item.productIndex].price,
          0,
        );
        const discount = rand() < 0.15 ? Math.round(subtotal * 0.02) : 0;
        const sale = insertSale.run(
          `INV-${invoiceSeq}`,
          rand() < 0.3 ? "Regular customer" : "Walk-in customer",
          subtotal,
          discount,
          subtotal - discount,
          isoDaysAgo(daysAgo, 9 + Math.floor(rand() * 10)),
        );
        const saleId = Number(sale.lastInsertRowid);
        for (const item of bucket) {
          const p = PRODUCTS[item.productIndex];
          insertSaleItem.run(
            saleId,
            productIds[item.productIndex],
            item.quantity,
            p.price,
            item.quantity * p.price,
          );
        }
      }
    }

    // Opening-stock movements make the audit trail reconcile exactly:
    // opening (current + sold) minus every seeded sale = current stock.
    PRODUCTS.forEach((p, i) => {
      const opening = p.stock + soldTotals[i];
      insertMovement.run(
        productIds[i],
        "OPENING",
        opening,
        opening,
        "Opening stock at system setup",
        "SEED",
        isoDaysAgo(HISTORY_DAYS, 8),
      );
      if (soldTotals[i] > 0) {
        insertMovement.run(
          productIds[i],
          "SALE",
          -soldTotals[i],
          p.stock,
          `Seeded sales history (${HISTORY_DAYS} days, see sales invoices)`,
          "SEED-HISTORY",
          isoDaysAgo(0, 8),
        );
      }
    });

    // A few purchase orders in realistic states.
    const insertPO = db.prepare(
      "INSERT INTO purchase_orders (po_no, supplier_id, status, total, created_at, received_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const insertPOItem = db.prepare(
      "INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)",
    );
    const seedPOs: { supplier: number; status: string; daysAgo: number; items: [number, number][] }[] = [
      { supplier: 4, status: "ORDERED", daysAgo: 0, items: [[6, 60], [8, 40], [9, 30]] },
      { supplier: 2, status: "ORDERED", daysAgo: 1, items: [[3, 50], [25, 40]] },
      { supplier: 1, status: "RECEIVED", daysAgo: 6, items: [[0, 30], [1, 20], [4, 40]] },
      { supplier: 5, status: "DRAFT", daysAgo: 0, items: [[17, 24], [19, 60]] },
    ];
    seedPOs.forEach((po, idx) => {
      const total = po.items.reduce(
        (sum, [productIndex, qty]) => sum + qty * PRODUCTS[productIndex].cost,
        0,
      );
      const info = insertPO.run(
        `PO-${2001 + idx}`,
        po.supplier,
        po.status,
        total,
        isoDaysAgo(po.daysAgo, 10),
        po.status === "RECEIVED" ? isoDaysAgo(po.daysAgo - 2, 11) : null,
      );
      const poId = Number(info.lastInsertRowid);
      for (const [productIndex, qty] of po.items) {
        insertPOItem.run(
          poId,
          productIds[productIndex],
          qty,
          PRODUCTS[productIndex].cost,
          qty * PRODUCTS[productIndex].cost,
        );
      }
    });
  });

  run();
}
