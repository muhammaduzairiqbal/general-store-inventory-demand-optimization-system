# General Store Inventory & Demand Optimization System

A professional, fully working full-stack web application for running a general
store: product inventory, point of sale, purchase orders, stock audit history,
reports with CSV export, and a demand-optimization engine that forecasts sales
and tells the shopkeeper **what to reorder, how much, and when** — so shelves
neither run empty nor pile up with overstock.

> **Internship context:** This is the core project from a Full Stack Web
> Development internship at **Monosoft Technologies (Pvt) Ltd**, as listed in
> the internship report and experience letter. The report describes a
> web-based inventory system with a frontend interface, backend functionality,
> data integration, and demand optimization to reduce overstocking and
> shortages. The exact technology stack was not specified in those documents;
> the stack below is the stack used for this build.

## Features

- **Dashboard** — KPIs (products, stock value in PKR, low/out-of-stock counts,
  today's sales, pending purchase orders), 30-day sales trend chart, stock
  value by category, top products, low-stock alerts, forecast summary.
- **Inventory** — full product CRUD with SKU/barcode, category, supplier,
  cost/sale price and margin, stock, reorder level, unit and expiry date;
  search, category/status filters, sorting and pagination; stock-status badges.
- **Stock movements & audit trail** — stock in/out/adjustments with reasons;
  every sale, purchase receipt and manual change is recorded, and stock can
  never go below zero.
- **Point of Sale (POS)** — tap-to-add product grid, multi-item cart with
  quantity controls, customer name, discount, atomic checkout (stock is
  checked and decremented in one database transaction — overselling is
  impossible), printable receipt/invoice, and sales history.
- **Purchase orders** — create orders to suppliers, receive stock into
  inventory in one click (with movement records), cancel orders, and
  draft/ordered/received/cancelled statuses. Double-receiving is blocked.
- **Demand optimization** — real forecasting from 90 days of sales history
  (see formulas below): forecast daily demand, safety stock, reorder point,
  economic order quantity (EOQ), suggested order quantity, days of stock
  left, and shortage/overstock risk classification, with CSV export.
- **Reports** — inventory valuation (cost and sale value), sales by day and
  category for 7/30/90 days, and CSV exports (inventory, low stock, sales
  detail, demand forecast) that open directly in Excel.
- **Scan & Add Stock — three ways to register stock, user chooses:**
  1. **Manual entry** — search the product, type the quantity, confirm; or add
     a brand-new product manually with category/subcategory/brand.
  2. **Barcode scan** — camera scanning (BarcodeDetector where available,
     ZXing fallback elsewhere) or typed barcode. The product is recognised
     with its brand and category (e.g. Beverages › Cold Drinks › Pepsi);
     quantity is typed, tapped +/−, or **spoken** (“I have 26 of these”, via
     Web Speech Recognition where available). **Crate mode:** scanning a crate
     barcode (or choosing crates) auto-calculates units — crates × pack size
     + loose units — and registers them after confirmation. Unknown barcodes
     open the add-product form prefilled, so the barcode is recognised next time.
  3. **Product photo scan (AI, no barcode needed)** — photograph the product
     itself (cold drink, water bottle, masala packet, soap…). On-device
     identification (TensorFlow.js MobileNet image model + Tesseract.js OCR of
     packaging text, both lazy-loaded) suggests what it is and auto-fills
     category + subcategory + brand. The user confirms/corrects and enters
     quantity (typed or spoken) before anything is added; matching products
     get stock added, new products are created in the identified category and
     the photo is saved as the product image (JPEG/PNG/WebP, max 2 MB,
     validated server-side).
- **Categories, subcategories & brands** — explicit hierarchy, e.g.
  *Beverages › Cold Drinks › Pepsi*, *Groceries & Staples › Spices › National*.
  Product forms let you select or create category/subcategory/brand inline,
  plus quantity, prices, reorder level, barcode, crate barcode and
  units-per-crate/pack size.
- **Suppliers** — add/edit with contact details and supplier lead times
  (lead time feeds the forecast).
- **Seed data** — a realistic Pakistani general store: 29 products (atta, rice,
  sugar, tea, milk, soap, Coca-Cola, Pepsi…), 6 categories with subcategories
  and brands, 6 local suppliers, PKR prices, barcodes and crate pack sizes, and
  90 days of deterministic sales history with weekly seasonality and trend, so
  charts and forecasts are meaningful from the first run.
- **Quality** — server-side validation (Zod) with clear error messages, empty
  and loading states, responsive mobile-friendly UI, accessible labels, and an
  automated test suite.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18 + TypeScript + Vite, custom CSS design system, SVG charts |
| Backend | Node.js + Express + TypeScript, Zod validation |
| Database | SQLite via better-sqlite3 (single file, zero setup, transactions) |
| Tests | Vitest + Supertest (demand maths, API, stock/sale integrity) |
| CI | GitHub Actions (typecheck, test, build) |

SQLite was chosen deliberately: the whole store runs from one folder with no
database server to install, while still giving real SQL, foreign keys and
atomic transactions. The schema is standard SQL and can be migrated to
PostgreSQL later if the store grows.

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React + TypeScript UI<br/>Dashboard · Inventory · POS<br/>Orders · Demand · Reports]
    end
    subgraph Server["Node.js server (Express)"]
        API[REST API /api/*<br/>Zod validation]
        DEMAND[Demand engine<br/>forecast · safety stock<br/>reorder point · EOQ]
        API --> DEMAND
    end
    DB[(SQLite database<br/>products · sales · stock_movements<br/>purchase_orders · suppliers)]
    UI -->|JSON over HTTP| API
    API --> DB
    DEMAND --> DB
```

In development, Vite serves the frontend on port 5173 and proxies `/api` to
the Express server on port 4000. In production, Express serves the built
frontend and the API from a single port.

## Demand optimization — how it works

For every product, the engine reads the last **90 days** of daily sales
(including zero-sale days) and computes:

| Figure | Formula |
| --- | --- |
| Average daily demand | mean of daily units sold |
| Forecast daily demand | exponential smoothing, α = 0.3 (recent days weigh more) |
| Safety stock | `1.65 × σ(daily demand) × √(supplier lead time)` ≈ 95% service level |
| Reorder point | `forecast × lead time + safety stock` |
| Suggested order quantity | `max(0, forecast × (lead time + 7-day review) + safety stock − current stock)` |
| EOQ | `√(2 × annual demand × Rs 500 ordering cost ÷ (25% × unit cost))` |
| Days of stock left | `current stock ÷ forecast daily demand` |
| Risk | out of stock · shortage risk (stock ≤ reorder point) · overstock (> 90 days of stock) · healthy |

Worked example: a product selling a forecast 10 units/day from a supplier with
a 3-day lead time and no demand variability has a reorder point of 30 — order
when stock reaches 30, and the suggested quantity tops stock back up to cover
lead time plus one review week.

### Demo barcodes (try on the Scan & Add Stock screen)

| Barcode | What it recognises |
| --- | --- |
| `5449000000996` | Coca-Cola 1.5L — single bottle (Beverages › Cold Drinks › Coca-Cola) |
| `5449000001009` | Coca-Cola **crate of 24** — opens in crate mode |
| `4060800101234` | Pepsi 1.5L — single bottle |
| `8964000012345` | Lay's Chips Masala (Snacks › Chips) |
| `8964000023456` | Tapal Danedar Tea 950g (Beverages › Tea & Coffee) |

### How AI product identification works — and its honest limits

1. **Image model:** TensorFlow.js **MobileNet v2** runs entirely in the
   browser (no API key, photo never leaves the device for this step). Its
   ImageNet labels (e.g. *pop bottle*, *water bottle*, *packet*, *soap
   dispenser*) are mapped to general-store categories/subcategories by a
   tested mapping layer (`shared/product-recognition.ts`).
2. **OCR:** Tesseract.js reads packaging text in the browser; brand/product
   words (Pepsi, masala, Lifebuoy, Colgate…) strengthen or correct the
   suggestion and fill in the brand.
3. **Optional vision API:** set `VISION_API_URL` + `VISION_API_KEY` (see
   `.env.example`) to use a server-side vision service for stronger
   brand-level identification. The app works fully without a key.
4. **Confirm before registering:** identification is automatic, but stock is
   only added after the user checks the suggestion and confirms quantity, so
   a wrong guess never pollutes inventory. Low-confidence results explicitly
   ask the user to choose/correct.

Limits: recognition works best for common packaged goods in good light with
the label facing the camera. Brand-level accuracy from a photo alone is not
guaranteed — barcode scanning is the exact method. Counting items from a
photo of a crate is only an estimate (hidden items get miscounted), so stock
is never registered from a photo count alone; the reliable automatic path is
crate barcode + pack-size maths with user confirmation. Camera scanning needs
camera permission (denial is handled gracefully) and voice quantity needs a
browser with Speech Recognition; typed entry always works as fallback.

## Getting started

Requirements: **Node.js 20 or newer** and npm.

```bash
# 1. Install dependencies
npm install

# 2. Run in development (frontend + API together)
npm run dev
#    Frontend: http://localhost:5173
#    API:      http://localhost:4000/api/health

# 3. Or build and run as a single production server
npm run build
npm start
#    App: http://localhost:4000
```

The SQLite database (`data/store.db`) is created and **seeded automatically**
on first run — no setup step needed. To reset to fresh demo data:

```bash
npm run seed -- --force
```

Optional environment variables (see `.env.example`): `PORT` (default 4000) and
`DATABASE_PATH` (default `./data/store.db`).

Optional, for fully offline AI photo identification: download the MobileNet
model weights once into `data/models/` (otherwise the browser downloads them
from the TF.js CDN on first use, needing internet once). OCR assets are served
locally from npm packages and need no download.

```bash
npm run setup:models
```

## Tests

```bash
npm test          # Vitest: demand maths + API integration tests
npm run typecheck # TypeScript strict check
npm run build     # typecheck + production frontend build
```

Tests cover forecast/safety-stock/reorder/EOQ calculations, product CRUD and
validation, duplicate-SKU rejection, atomic multi-item sales, oversell
prevention, negative-stock prevention, purchase-order receiving (including
double-receive blocking), reports and CSV export.

## API endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| GET | `/api/dashboard` | KPIs, sales trend, category stock, alerts, forecast summary |
| GET/POST | `/api/categories`, PUT `/api/categories/:id` | Categories |
| GET/POST | `/api/suppliers`, PUT `/api/suppliers/:id` | Suppliers |
| GET/POST | `/api/products` | List (search/filter/sort/paginate) and create products |
| PUT/DELETE | `/api/products/:id` | Update / delete a product |
| GET/POST | `/api/stock-movements` | Audit history / manual stock in-out-adjust |
| GET/POST | `/api/sales`, GET `/api/sales/:id` | Sales history, POS checkout, invoice detail |
| GET/POST | `/api/purchase-orders` | List / create purchase orders |
| POST | `/api/purchase-orders/:id/receive` · `/cancel` | Receive stock / cancel order |
| GET/POST | `/api/subcategories`, `/api/brands` | Subcategories (per category) and brands |
| GET | `/api/products/barcode/:code` | Barcode lookup (unit or crate barcode) |
| POST | `/api/scan/stock-in` | Scan stock-in by units or crates × pack size + loose |
| POST | `/api/scan/identify` | Optional server vision API identification (needs env key) |
| POST | `/api/products/:id/image` | Save validated product photo (JPEG/PNG/WebP ≤ 2 MB) |
| GET | `/api/demand` | Forecast, reorder points, suggested orders, risk |
| GET | `/api/reports/inventory` · `/api/reports/sales?days=30` | Valuation and sales reports |
| GET | `/api/reports/*.csv` | CSV exports: inventory, low-stock, sales, demand |

## Database schema

```mermaid
erDiagram
    CATEGORIES ||--o{ PRODUCTS : classifies
    SUPPLIERS ||--o{ PRODUCTS : supplies
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
    PRODUCTS ||--o{ STOCK_MOVEMENTS : audited_by
    PRODUCTS ||--o{ SALE_ITEMS : sold_in
    SALES ||--|{ SALE_ITEMS : contains
    PRODUCTS ||--o{ PURCHASE_ORDER_ITEMS : ordered_in
    PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_ITEMS : contains
```

Tables: `categories`, `subcategories`, `brands`, `suppliers`, `products`
(with barcode, crate barcode, pack size and product image), `stock_movements`, `sales`,
`sale_items`, `purchase_orders`, `purchase_order_items`. Stock integrity is
enforced with `CHECK (stock >= 0)`, foreign keys, and transactions around
sales, stock adjustments and purchase-order receiving.

## Project structure

```
├── server/
│   ├── index.ts       # server entry point (auto-seeds on first run)
│   ├── app.ts         # Express REST API (all endpoints)
│   ├── db.ts          # SQLite connection + schema
│   ├── seed.ts        # deterministic Pakistani general-store seed data
│   ├── seed-cli.ts    # npm run seed [-- --force]
│   └── demand.ts      # demand-optimization maths (pure, unit-tested)
├── src/
│   ├── App.tsx        # React UI: dashboard, inventory, POS, orders, demand, reports
│   ├── ScanPage.tsx   # Manual / Barcode Scan / crate mode / voice quantity
│   ├── PhotoScan.tsx  # AI product photo identification (MobileNet + OCR, lazy-loaded)
│   ├── api.ts         # typed API client + formatting helpers
│   └── styles.css     # design system (responsive, print receipt styles)
├── shared/
│   ├── scan.ts                # spoken-quantity parsing + crate maths
│   └── product-recognition.ts # AI label/OCR -> category mapping, image validation
├── tests/
│   ├── demand.test.ts # forecast formula tests
│   ├── scan.test.ts   # barcode/crate/voice/AI-mapping tests
│   └── api.test.ts    # API integration tests (in-memory database)
└── .github/workflows/ci.yml
```

## Honest limits & future work

- **No login/authentication yet.** This build is a single-store local system;
  adding user accounts and roles (owner vs. cashier) is the first future step
  before any multi-user or hosted deployment.
- **Single store, single currency (PKR)**, no tax (GST) calculation on invoices.
- AI photo identification is assistive: it suggests, the user confirms.
  Brand-level accuracy from photos needs a barcode or a configured vision API.
- No photo-based crate counting: hidden items make photo counts unreliable,
  so crate registration uses crate barcode + pack-size maths with confirmation.
- Forecast uses exponential smoothing; seasonal models (e.g. Ramadan/Eid
  effects) and supplier-price optimisation are future improvements.
- SQLite suits one shop; a hosted multi-branch version should move to
  PostgreSQL with proper backups.

## License

MIT — see [LICENSE](LICENSE).
