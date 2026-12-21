import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  api,
  pkr,
  formatDate,
  type Brand,
  type Category,
  type DemandItem,
  type Movement,
  type Product,
  type PurchaseOrder,
  type SaleDetail,
  type SaleSummary,
  type Subcategory,
  type Supplier,
} from "./api";
import ScanPage from "./ScanPage";

type Page = "dashboard" | "inventory" | "scan" | "pos" | "orders" | "demand" | "reports" | "manage";

const NAV: { id: Page; label: string; icon: string }[] = [
  { id: "dashboard", label: "Dashboard", icon: "◈" },
  { id: "inventory", label: "Inventory", icon: "▦" },
  { id: "scan", label: "Scan & Add Stock", icon: "📷" },
  { id: "pos", label: "Point of Sale", icon: "🧾" },
  { id: "orders", label: "Purchase Orders", icon: "🚚" },
  { id: "demand", label: "Demand Optimization", icon: "📈" },
  { id: "reports", label: "Reports", icon: "📊" },
  { id: "manage", label: "Categories & Brands", icon: "⚙" },
];

function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loader());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}

function StatusBadge({ status }: { status: Product["status"] }) {
  const label = { IN_STOCK: "In stock", LOW_STOCK: "Low stock", OUT_OF_STOCK: "Out of stock" }[status];
  return <span className={`badge badge-${status.toLowerCase()}`}>{label}</span>;
}

function RiskBadge({ risk }: { risk: DemandItem["risk"] }) {
  const label = {
    OUT_OF_STOCK: "Out of stock",
    SHORTAGE_RISK: "Shortage risk",
    HEALTHY: "Healthy",
    OVERSTOCK: "Overstock",
  }[risk];
  return <span className={`badge badge-risk-${risk.toLowerCase()}`}>{label}</span>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close dialog">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

interface DashboardData {
  kpis: {
    totalProducts: number;
    stockValue: number;
    lowStockCount: number;
    outOfStockCount: number;
    todaySales: number;
    todayInvoices: number;
    pendingPurchaseOrders: number;
  };
  salesTrend: { day: string; revenue: number; invoices: number }[];
  categoryStock: { name: string; products: number; units: number; value: number }[];
  topProducts: { name: string; units: number; revenue: number }[];
  lowStockAlerts: Product[];
  forecastSummary: {
    shortageRisk: number;
    overstock: number;
    suggestedOrderValue: number;
    topReorder: {
      name: string;
      stock: number;
      forecastDailyDemand: number;
      suggestedOrderQuantity: number;
      daysOfStockLeft: number | null;
      risk: DemandItem["risk"];
    }[];
  };
}

function SalesChart({ data }: { data: DashboardData["salesTrend"] }) {
  const max = Math.max(...data.map((d) => d.revenue), 1);
  const width = 720;
  const height = 200;
  const points = data
    .map((d, i) => `${(i / Math.max(data.length - 1, 1)) * width},${height - (d.revenue / max) * (height - 24) - 8}`)
    .join(" ");
  return (
    <figure className="chart" aria-label="Sales revenue trend, last 30 days">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img">
        <defs>
          <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0f766e" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#0f766e" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <polygon points={`0,${height} ${points} ${width},${height}`} fill="url(#salesFill)" />
        <polyline points={points} fill="none" stroke="#0f766e" strokeWidth="2.5" strokeLinejoin="round" />
      </svg>
      <figcaption>
        <span>{formatDate(data[0]?.day ?? "")}</span>
        <span>Peak day: {pkr(max)}</span>
        <span>{formatDate(data[data.length - 1]?.day ?? "")}</span>
      </figcaption>
    </figure>
  );
}

function DashboardPage({ go }: { go: (p: Page) => void }) {
  const { data, error, loading } = useLoad(() => api.get<DashboardData>("/api/dashboard"));
  if (loading) return <p className="muted">Loading dashboard…</p>;
  if (error || !data) return <p className="error-box">{error || "No data"}</p>;
  const k = data.kpis;
  const maxCategory = Math.max(...data.categoryStock.map((c) => c.value), 1);
  return (
    <div className="page">
      <div className="kpi-grid">
        <div className="kpi"><span>Total products</span><strong>{k.totalProducts}</strong><small>across all categories</small></div>
        <div className="kpi"><span>Stock value (cost)</span><strong>{pkr(k.stockValue)}</strong><small>money sitting on shelves</small></div>
        <div className="kpi warn"><span>Low stock</span><strong>{k.lowStockCount}</strong><small>{k.outOfStockCount} out of stock</small></div>
        <div className="kpi good"><span>Today's sales</span><strong>{pkr(k.todaySales)}</strong><small>{k.todayInvoices} invoices today</small></div>
        <div className="kpi"><span>Pending purchase orders</span><strong>{k.pendingPurchaseOrders}</strong><small>draft or ordered</small></div>
        <div className="kpi warn"><span>Forecast shortage risk</span><strong>{data.forecastSummary.shortageRisk}</strong><small>{data.forecastSummary.overstock} overstocked lines</small></div>
      </div>

      <div className="grid-2">
        <section className="card">
          <h3>Sales trend — last 30 days</h3>
          <SalesChart data={data.salesTrend} />
        </section>
        <section className="card">
          <h3>Stock value by category</h3>
          <div className="bar-list">
            {data.categoryStock.map((c) => (
              <div className="bar-row" key={c.name}>
                <span className="bar-label">{c.name}</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(c.value / maxCategory) * 100}%` }} /></div>
                <span className="bar-value">{pkr(c.value)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="grid-3">
        <section className="card">
          <h3>⚠ Low-stock alerts</h3>
          {data.lowStockAlerts.length === 0 ? (
            <p className="muted">Nothing is low right now. 🎉</p>
          ) : (
            <ul className="plain-list">
              {data.lowStockAlerts.map((p) => (
                <li key={p.id}>
                  <span>{p.name}</span>
                  <span className="list-end"><strong>{p.stock} {p.unit}</strong> <StatusBadge status={p.status} /></span>
                </li>
              ))}
            </ul>
          )}
          <button className="btn btn-ghost" onClick={() => go("inventory")}>Open inventory →</button>
        </section>

        <section className="card">
          <h3>Top products — last 30 days</h3>
          <ol className="plain-list ranked">
            {data.topProducts.map((t) => (
              <li key={t.name}>
                <span>{t.name}<small>{t.units} units sold</small></span>
                <strong>{pkr(t.revenue)}</strong>
              </li>
            ))}
          </ol>
        </section>

        <section className="card">
          <h3>📈 Demand forecast summary</h3>
          <p className="muted">
            Suggested reorder value: <strong>{pkr(data.forecastSummary.suggestedOrderValue)}</strong>
          </p>
          <ul className="plain-list">
            {data.forecastSummary.topReorder.map((r) => (
              <li key={r.name}>
                <span>{r.name}<small>{r.daysOfStockLeft === null ? "—" : `${Math.round(r.daysOfStockLeft)} days of stock left`}</small></span>
                <span className="list-end">Order <strong>{r.suggestedOrderQuantity}</strong></span>
              </li>
            ))}
          </ul>
          <button className="btn btn-ghost" onClick={() => go("demand")}>See full forecast →</button>
        </section>
      </div>
    </div>
  );
}

interface ProductList {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const emptyProductForm = {
  sku: "",
  barcode: "",
  name: "",
  categoryId: 0,
  subcategoryId: "" as string,
  newSubcategory: "",
  brandId: "" as string,
  newBrand: "",
  packSize: "1",
  crateBarcode: "",
  supplierId: "" as string,
  costPrice: "",
  salePrice: "",
  stock: "0",
  reorderLevel: "10",
  unit: "pcs",
  expiryDate: "",
};

function InventoryPage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [form, setForm] = useState(emptyProductForm);
  const [formError, setFormError] = useState("");
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const [historyFor, setHistoryFor] = useState<Product | null>(null);

  const categories = useLoad(() => api.get<Category[]>("/api/categories"));
  const subcategories = useLoad(() => api.get<Subcategory[]>("/api/subcategories"));
  const brands = useLoad(() => api.get<Brand[]>("/api/brands"));
  const suppliers = useLoad(() => api.get<Supplier[]>("/api/suppliers"));
  const query = new URLSearchParams({
    search,
    sort,
    page: String(page),
    pageSize: "10",
    ...(categoryId ? { categoryId } : {}),
    ...(status ? { status } : {}),
  }).toString();
  const products = useLoad(() => api.get<ProductList>(`/api/products?${query}`), [query]);

  const openForm = (product: Product | "new") => {
    setFormError("");
    if (product === "new") {
      setForm({ ...emptyProductForm, categoryId: categories.data?.[0]?.id ?? 0 });
    } else {
      setForm({
        sku: product.sku,
        barcode: product.barcode,
        name: product.name,
        categoryId: product.categoryId,
        subcategoryId: product.subcategoryId ? String(product.subcategoryId) : "",
        newSubcategory: "",
        brandId: product.brandId ? String(product.brandId) : "",
        newBrand: "",
        packSize: String(product.packSize || 1),
        crateBarcode: product.crateBarcode || "",
        supplierId: product.supplierId ? String(product.supplierId) : "",
        costPrice: String(product.costPrice),
        salePrice: String(product.salePrice),
        stock: String(product.stock),
        reorderLevel: String(product.reorderLevel),
        unit: product.unit,
        expiryDate: product.expiryDate ?? "",
      });
    }
    setEditing(product);
  };

  const submitProduct = async (e: FormEvent) => {
    e.preventDefault();
    let subcategoryId: number | null = form.subcategoryId ? Number(form.subcategoryId) : null;
    let brandId: number | null = form.brandId ? Number(form.brandId) : null;
    try {
      if (form.newSubcategory.trim()) {
        const created = await api.post<Subcategory>("/api/subcategories", {
          categoryId: Number(form.categoryId),
          name: form.newSubcategory.trim(),
        });
        subcategoryId = created.id;
      }
      if (form.newBrand.trim()) {
        const created = await api.post<Brand>("/api/brands", { name: form.newBrand.trim() });
        brandId = created.id;
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create subcategory/brand");
      return;
    }
    const body = {
      sku: form.sku.trim(),
      barcode: form.barcode.trim(),
      crateBarcode: form.crateBarcode.trim(),
      packSize: Number(form.packSize) || 1,
      name: form.name.trim(),
      categoryId: Number(form.categoryId),
      subcategoryId,
      brandId,
      supplierId: form.supplierId ? Number(form.supplierId) : null,
      costPrice: Number(form.costPrice),
      salePrice: Number(form.salePrice),
      stock: Number(form.stock),
      reorderLevel: Number(form.reorderLevel),
      unit: form.unit.trim() || "pcs",
      expiryDate: form.expiryDate || null,
    };
    if (!body.sku || !body.name || !body.categoryId) {
      setFormError("SKU, product name and category are required.");
      return;
    }
    if ([body.costPrice, body.salePrice, body.stock, body.reorderLevel].some((n) => Number.isNaN(n) || n < 0)) {
      setFormError("Prices, stock and reorder level must be zero or more.");
      return;
    }
    try {
      if (editing === "new") {
        await api.post("/api/products", body);
        toast(`Product "${body.name}" added.`);
      } else if (editing) {
        await api.put(`/api/products/${editing.id}`, body);
        toast(`Product "${body.name}" updated.`);
      }
      setEditing(null);
      void products.reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save product");
    }
  };

  const removeProduct = async (p: Product) => {
    if (!window.confirm(`Delete "${p.name}"? This cannot be undone.`)) return;
    try {
      await api.delete(`/api/products/${p.id}`);
      toast(`Deleted "${p.name}".`);
      void products.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Delete failed", false);
    }
  };

  return (
    <div className="page">
      <div className="toolbar card">
        <input
          aria-label="Search products"
          placeholder="Search by name, SKU or barcode…"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        />
        <select aria-label="Filter by category" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }}>
          <option value="">All categories</option>
          {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Filter by stock status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All stock levels</option>
          <option value="IN_STOCK">In stock</option>
          <option value="LOW_STOCK">Low stock</option>
          <option value="OUT_OF_STOCK">Out of stock</option>
        </select>
        <select aria-label="Sort products" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="name">Sort: Name</option>
          <option value="stockAsc">Sort: Stock (low first)</option>
          <option value="stockDesc">Sort: Stock (high first)</option>
          <option value="valueDesc">Sort: Stock value</option>
          <option value="priceDesc">Sort: Sale price</option>
        </select>
        <button className="btn btn-primary" onClick={() => openForm("new")}>+ Add product</button>
      </div>

      <section className="card table-card">
        {products.loading ? (
          <p className="muted pad">Loading products…</p>
        ) : products.error ? (
          <p className="error-box">{products.error}</p>
        ) : !products.data || products.data.items.length === 0 ? (
          <p className="muted pad">No products match. Try a different search, or add a new product.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Product</th><th>Category</th><th>Supplier</th><th>Cost</th><th>Sale price</th>
                    <th>Margin</th><th>Stock</th><th>Status</th><th>Expiry</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {products.data.items.map((p) => (
                    <tr key={p.id}>
                      <td><strong>{p.name}</strong><small className="cell-sub">{p.sku}{p.barcode ? ` · ${p.barcode}` : ""}{p.brandName ? ` · ${p.brandName}` : ""}</small></td>
                      <td>{p.categoryName}{p.subcategoryName ? <small className="cell-sub">› {p.subcategoryName}</small> : null}</td>
                      <td>{p.supplierName ?? "—"}</td>
                      <td>{pkr(p.costPrice)}</td>
                      <td>{pkr(p.salePrice)}</td>
                      <td>{p.marginPercent}%</td>
                      <td><strong>{p.stock}</strong> {p.unit}<small className="cell-sub">reorder at {p.reorderLevel}</small></td>
                      <td><StatusBadge status={p.status} /></td>
                      <td>{p.expiryDate ? formatDate(p.expiryDate) : "—"}</td>
                      <td className="actions">
                        <button className="btn btn-small" onClick={() => openForm(p)}>Edit</button>
                        <button className="btn btn-small" onClick={() => setAdjusting(p)}>Adjust stock</button>
                        <button className="btn btn-small" onClick={() => setHistoryFor(p)}>History</button>
                        <button className="btn btn-small btn-danger" onClick={() => void removeProduct(p)}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>{products.data.total} products · Page {products.data.page} of {products.data.totalPages}</span>
              <div>
                <button className="btn btn-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
                <button className="btn btn-small" disabled={page >= products.data.totalPages} onClick={() => setPage(page + 1)}>Next →</button>
              </div>
            </div>
          </>
        )}
      </section>

      {editing && (
        <Modal title={editing === "new" ? "Add product" : `Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <form className="form-grid" onSubmit={submitProduct}>
            <Field label="Product name *"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Sugar 1kg" /></Field>
            <Field label="SKU *"><input required value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="e.g. GR-009" /></Field>
            <Field label="Barcode"><input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} /></Field>
            <Field label="Category *">
              <select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: Number(e.target.value) })}>
                {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Subcategory">
              <select value={form.subcategoryId} onChange={(e) => setForm({ ...form, subcategoryId: e.target.value })}>
                <option value="">Choose subcategory…</option>
                {(subcategories.data ?? []).filter((sc) => sc.categoryId === Number(form.categoryId)).map((sc) => (
                  <option key={sc.id} value={sc.id}>{sc.name}</option>
                ))}
              </select>
            </Field>
            <Field label="…or create a new subcategory">
              <input value={form.newSubcategory} onChange={(e) => setForm({ ...form, newSubcategory: e.target.value })} placeholder="e.g. Cold Drinks" />
            </Field>
            <Field label="Brand">
              <select value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                <option value="">Choose brand…</option>
                {(brands.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="…or create a new brand">
              <input value={form.newBrand} onChange={(e) => setForm({ ...form, newBrand: e.target.value })} placeholder="e.g. Pepsi" />
            </Field>
            <Field label="Units per crate / pack">
              <input type="number" min="1" step="1" value={form.packSize} onChange={(e) => setForm({ ...form, packSize: e.target.value })} />
            </Field>
            <Field label="Crate barcode">
              <input value={form.crateBarcode} onChange={(e) => setForm({ ...form, crateBarcode: e.target.value })} placeholder="Barcode on the crate (optional)" />
            </Field>
            <Field label="Supplier">
              <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
                <option value="">No supplier</option>
                {(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Cost price (PKR) *"><input required type="number" min="0" step="any" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} /></Field>
            <Field label="Sale price (PKR) *"><input required type="number" min="0" step="any" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} /></Field>
            <Field label="Stock quantity *"><input required type="number" min="0" step="1" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></Field>
            <Field label="Reorder level *"><input required type="number" min="0" step="1" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} /></Field>
            <Field label="Unit"><input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="pcs, kg, bottle…" /></Field>
            <Field label="Expiry date"><input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} /></Field>
            {formError && <p className="error-box span-2">{formError}</p>}
            <div className="form-actions span-2">
              <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary">{editing === "new" ? "Add product" : "Save changes"}</button>
            </div>
          </form>
        </Modal>
      )}

      {adjusting && (
        <AdjustStockModal
          product={adjusting}
          onClose={() => setAdjusting(null)}
          onDone={(msg) => { setAdjusting(null); toast(msg); void products.reload(); }}
          onError={(msg) => toast(msg, false)}
        />
      )}

      {historyFor && <MovementHistoryModal product={historyFor} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}

function AdjustStockModal({
  product, onClose, onDone, onError,
}: {
  product: Product;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [type, setType] = useState<"IN" | "OUT" | "ADJUSTMENT">("IN");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty === 0) {
      onError("Enter a whole-number quantity (not zero). For adjustments, use a minus sign to reduce stock.");
      return;
    }
    try {
      const result = await api.post<{ product: Product }>("/api/stock-movements", {
        productId: product.id, type, quantity: qty, reason,
      });
      onDone(`${product.name}: stock is now ${result.product.stock} ${result.product.unit}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Stock adjustment failed");
    }
  };
  return (
    <Modal title={`Adjust stock — ${product.name}`} onClose={onClose}>
      <p className="muted">Current stock: <strong>{product.stock} {product.unit}</strong>. Every change is written to the audit history.</p>
      <form className="form-grid single" onSubmit={submit}>
        <Field label="Movement type">
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="IN">Stock in (received)</option>
            <option value="OUT">Stock out (damaged / removed)</option>
            <option value="ADJUSTMENT">Adjustment (+ / − correction)</option>
          </select>
        </Field>
        <Field label="Quantity"><input required type="number" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder={type === "ADJUSTMENT" ? "e.g. -3 or 5" : "e.g. 24"} /></Field>
        <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged packets removed" /></Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save movement</button>
        </div>
      </form>
    </Modal>
  );
}

function MovementHistoryModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const { data, loading, error } = useLoad(
    () => api.get<Movement[]>(`/api/stock-movements?productId=${product.id}`),
    [product.id],
  );
  return (
    <Modal title={`Stock history — ${product.name}`} onClose={onClose}>
      {loading ? <p className="muted">Loading history…</p> : error ? <p className="error-box">{error}</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Change</th><th>Stock after</th><th>Reason</th></tr></thead>
            <tbody>
              {(data ?? []).map((m) => (
                <tr key={m.id}>
                  <td>{formatDate(m.createdAt)}</td>
                  <td>{m.type}</td>
                  <td className={m.quantityChange >= 0 ? "pos" : "neg"}>{m.quantityChange >= 0 ? "+" : ""}{m.quantityChange}</td>
                  <td>{m.stockAfter}</td>
                  <td>{m.reason}{m.reference ? <small className="cell-sub">{m.reference}</small> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

function PosPage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const products = useLoad(() => api.get<ProductList>("/api/products?pageSize=100&sort=name"));
  const sales = useLoad(() => api.get<SaleSummary[]>("/api/sales"));
  const [cart, setCart] = useState<Map<number, number>>(new Map());
  const [search, setSearch] = useState("");
  const [customer, setCustomer] = useState("");
  const [discount, setDiscount] = useState("0");
  const [receipt, setReceipt] = useState<SaleDetail | null>(null);
  const [busy, setBusy] = useState(false);

  const catalogue = (products.data?.items ?? []).filter(
    (p) => p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase()),
  );
  const cartLines = [...cart.entries()]
    .map(([id, qty]) => ({ product: (products.data?.items ?? []).find((p) => p.id === id)!, qty }))
    .filter((l) => l.product);
  const subtotal = cartLines.reduce((s, l) => s + l.qty * l.product.salePrice, 0);
  const discountValue = Math.max(0, Number(discount) || 0);
  const total = Math.max(0, subtotal - discountValue);

  const setQty = (product: Product, qty: number) => {
    setCart((prev) => {
      const next = new Map(prev);
      if (qty <= 0) next.delete(product.id);
      else next.set(product.id, Math.min(qty, product.stock));
      return next;
    });
  };

  const checkout = async () => {
    if (cartLines.length === 0) {
      toast("Add at least one product to the sale.", false);
      return;
    }
    setBusy(true);
    try {
      const sale = await api.post<SaleDetail>("/api/sales", {
        customerName: customer.trim() || "Walk-in customer",
        discount: discountValue,
        items: cartLines.map((l) => ({ productId: l.product.id, quantity: l.qty })),
      });
      setReceipt(sale);
      setCart(new Map());
      setCustomer("");
      setDiscount("0");
      toast(`Sale ${sale.invoiceNo} completed — ${pkr(sale.total)}. Stock updated.`);
      void products.reload();
      void sales.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Sale failed", false);
    } finally {
      setBusy(false);
    }
  };

  const viewReceipt = async (id: number) => {
    try {
      setReceipt(await api.get<SaleDetail>(`/api/sales/${id}`));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load invoice", false);
    }
  };

  return (
    <div className="page">
      <div className="grid-pos">
        <section className="card">
          <h3>Products</h3>
          <input aria-label="Search products to sell" placeholder="Search product or SKU…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {products.loading ? <p className="muted">Loading products…</p> : (
            <div className="pos-grid">
              {catalogue.map((p) => (
                <button
                  key={p.id}
                  className="pos-item"
                  disabled={p.stock === 0}
                  onClick={() => setQty(p, (cart.get(p.id) ?? 0) + 1)}
                  aria-label={`Add ${p.name} to sale`}
                >
                  <strong>{p.name}</strong>
                  <span>{pkr(p.salePrice)} · {p.stock} {p.unit} left</span>
                  {p.stock === 0 && <span className="badge badge-out_of_stock">Out of stock</span>}
                  {(cart.get(p.id) ?? 0) > 0 && <span className="pos-count">In cart: {cart.get(p.id)}</span>}
                </button>
              ))}
              {catalogue.length === 0 && <p className="muted">No products match your search.</p>}
            </div>
          )}
        </section>

        <section className="card cart-card">
          <h3>Current sale</h3>
          <Field label="Customer name (optional)">
            <input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Walk-in customer" />
          </Field>
          {cartLines.length === 0 ? (
            <p className="muted">Cart is empty. Tap a product to add it.</p>
          ) : (
            <ul className="plain-list">
              {cartLines.map(({ product: p, qty }) => (
                <li key={p.id}>
                  <span>{p.name}<small>{pkr(p.salePrice)} × {qty}</small></span>
                  <span className="qty-controls">
                    <button className="btn btn-small" aria-label={`Remove one ${p.name}`} onClick={() => setQty(p, qty - 1)}>−</button>
                    <strong>{qty}</strong>
                    <button className="btn btn-small" aria-label={`Add one more ${p.name}`} onClick={() => setQty(p, qty + 1)}>+</button>
                    <strong>{pkr(p.salePrice * qty)}</strong>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="totals">
            <div><span>Subtotal</span><strong>{pkr(subtotal)}</strong></div>
            <div>
              <label htmlFor="discount">Discount (PKR)</label>
              <input id="discount" type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            </div>
            <div className="grand"><span>Total</span><strong>{pkr(total)}</strong></div>
          </div>
          <button className="btn btn-primary btn-block" disabled={busy || cartLines.length === 0} onClick={() => void checkout()}>
            {busy ? "Completing sale…" : "Complete sale & print receipt"}
          </button>
          <p className="muted small">Stock is checked and reduced atomically — a sale can never sell more than is on the shelf.</p>
        </section>
      </div>

      <section className="card table-card">
        <h3 className="pad-x">Recent sales</h3>
        {sales.loading ? <p className="muted pad">Loading sales…</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Items</th><th>Discount</th><th>Total</th><th></th></tr></thead>
              <tbody>
                {(sales.data ?? []).slice(0, 15).map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.invoiceNo}</strong></td>
                    <td>{formatDate(s.createdAt)}</td>
                    <td>{s.customerName}</td>
                    <td>{s.units} units · {s.itemLines} lines</td>
                    <td>{pkr(s.discount)}</td>
                    <td><strong>{pkr(s.total)}</strong></td>
                    <td><button className="btn btn-small" onClick={() => void viewReceipt(s.id)}>Receipt</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {receipt && (
        <Modal title={`Receipt ${receipt.invoiceNo}`} onClose={() => setReceipt(null)}>
          <div className="receipt">
            <p className="receipt-head">General Store<br /><small>{formatDate(receipt.createdAt)} · {receipt.customerName}</small></p>
            <table>
              <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead>
              <tbody>
                {receipt.items.map((i) => (
                  <tr key={i.productId}><td>{i.productName}</td><td>{i.quantity}</td><td>{pkr(i.unitPrice)}</td><td>{pkr(i.lineTotal)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="totals">
              <div><span>Subtotal</span><strong>{pkr(receipt.subtotal)}</strong></div>
              <div><span>Discount</span><strong>−{pkr(receipt.discount)}</strong></div>
              <div className="grand"><span>Total paid</span><strong>{pkr(receipt.total)}</strong></div>
            </div>
            <p className="muted small center">Thank you for shopping with us!</p>
          </div>
          <div className="form-actions">
            <button className="btn" onClick={() => setReceipt(null)}>Close</button>
            <button className="btn btn-primary" onClick={() => window.print()}>Print receipt</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function OrdersPage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const orders = useLoad(() => api.get<PurchaseOrder[]>("/api/purchase-orders"));
  const suppliers = useLoad(() => api.get<Supplier[]>("/api/suppliers"));
  const products = useLoad(() => api.get<ProductList>("/api/products?pageSize=100&sort=name"));
  const [creating, setCreating] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [lines, setLines] = useState<{ productId: string; quantity: string }[]>([{ productId: "", quantity: "10" }]);
  const [formError, setFormError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const items = lines
      .filter((l) => l.productId && Number(l.quantity) > 0)
      .map((l) => ({ productId: Number(l.productId), quantity: Number(l.quantity) }));
    if (!supplierId || items.length === 0) {
      setFormError("Choose a supplier and at least one product with quantity.");
      return;
    }
    try {
      const po = await api.post<PurchaseOrder>("/api/purchase-orders", {
        supplierId: Number(supplierId), status: "ORDERED", items,
      });
      toast(`Purchase order ${po.poNo} created (${pkr(po.total)}).`);
      setCreating(false);
      setLines([{ productId: "", quantity: "10" }]);
      void orders.reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create purchase order");
    }
  };

  const act = async (po: PurchaseOrder, action: "receive" | "cancel") => {
    try {
      const updated = await api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/${action}`);
      toast(
        action === "receive"
          ? `${updated.poNo} received — stock increased for ${updated.items.length} product(s).`
          : `${updated.poNo} cancelled.`,
      );
      void orders.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", false);
    }
  };

  return (
    <div className="page">
      <div className="toolbar card">
        <p className="muted grow">Order stock from suppliers, then receive it into inventory with one click.</p>
        <button className="btn btn-primary" onClick={() => { setFormError(""); setCreating(true); }}>+ New purchase order</button>
      </div>

      {orders.loading ? <p className="muted">Loading purchase orders…</p> : orders.error ? <p className="error-box">{orders.error}</p> : (
        <div className="card-list">
          {(orders.data ?? []).map((po) => (
            <section className="card" key={po.id}>
              <div className="card-head">
                <div>
                  <h3>{po.poNo} — {po.supplierName}</h3>
                  <small className="muted">Created {formatDate(po.createdAt)}{po.receivedAt ? ` · Received ${formatDate(po.receivedAt)}` : ""}</small>
                </div>
                <span className={`badge badge-po-${po.status.toLowerCase()}`}>{po.status}</span>
              </div>
              <ul className="plain-list">
                {po.items.map((i) => (
                  <li key={i.productId}>
                    <span>{i.productName}<small>{i.quantity} {i.unit} × {pkr(i.unitCost)}</small></span>
                    <strong>{pkr(i.lineTotal)}</strong>
                  </li>
                ))}
              </ul>
              <div className="card-foot">
                <strong>Total: {pkr(po.total)}</strong>
                <span className="actions">
                  {(po.status === "ORDERED" || po.status === "DRAFT") && (
                    <>
                      <button className="btn btn-small btn-primary" onClick={() => void act(po, "receive")}>Receive stock</button>
                      <button className="btn btn-small btn-danger" onClick={() => void act(po, "cancel")}>Cancel</button>
                    </>
                  )}
                </span>
              </div>
            </section>
          ))}
          {(orders.data ?? []).length === 0 && <p className="muted">No purchase orders yet.</p>}
        </div>
      )}

      {creating && (
        <Modal title="New purchase order" onClose={() => setCreating(false)}>
          <form className="form-grid single" onSubmit={submit}>
            <Field label="Supplier *">
              <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Choose supplier…</option>
                {(suppliers.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>{s.name} (lead time {s.leadTimeDays} days)</option>
                ))}
              </select>
            </Field>
            {lines.map((line, idx) => (
              <div className="po-line" key={idx}>
                <Field label={`Product ${idx + 1}`}>
                  <select
                    value={line.productId}
                    onChange={(e) => setLines(lines.map((l, i) => (i === idx ? { ...l, productId: e.target.value } : l)))}
                  >
                    <option value="">Choose product…</option>
                    {(products.data?.items ?? []).map((p) => (
                      <option key={p.id} value={p.id}>{p.name} — cost {pkr(p.costPrice)}, stock {p.stock}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Quantity">
                  <input type="number" min="1" step="1" value={line.quantity}
                    onChange={(e) => setLines(lines.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)))} />
                </Field>
                {lines.length > 1 && (
                  <button type="button" className="btn btn-small btn-danger" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>Remove</button>
                )}
              </div>
            ))}
            <button type="button" className="btn btn-ghost" onClick={() => setLines([...lines, { productId: "", quantity: "10" }])}>+ Add another product</button>
            {formError && <p className="error-box">{formError}</p>}
            <div className="form-actions">
              <button type="button" className="btn" onClick={() => setCreating(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Create order</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

interface DemandData {
  method: Record<string, string>;
  summary: { outOfStock: number; shortageRisk: number; overstock: number; healthy: number; suggestedOrderValue: number };
  items: DemandItem[];
}

function DemandPage() {
  const { data, loading, error } = useLoad(() => api.get<DemandData>("/api/demand"));
  const [filter, setFilter] = useState("ALL");
  const items = useMemo(
    () => (data?.items ?? []).filter((i) => filter === "ALL" || i.risk === filter),
    [data, filter],
  );
  if (loading) return <p className="muted">Analysing 90 days of sales history…</p>;
  if (error || !data) return <p className="error-box">{error || "No forecast data"}</p>;
  const s = data.summary;
  return (
    <div className="page">
      <div className="kpi-grid">
        <div className="kpi warn"><span>Out of stock</span><strong>{s.outOfStock}</strong><small>order immediately</small></div>
        <div className="kpi warn"><span>Shortage risk</span><strong>{s.shortageRisk}</strong><small>at or below reorder point</small></div>
        <div className="kpi"><span>Overstocked</span><strong>{s.overstock}</strong><small>more than 90 days of stock</small></div>
        <div className="kpi good"><span>Healthy</span><strong>{s.healthy}</strong><small>stock level is right</small></div>
        <div className="kpi"><span>Suggested reorder value</span><strong>{pkr(s.suggestedOrderValue)}</strong><small>to cover lead time + 1 week</small></div>
      </div>

      <section className="card">
        <h3>How the forecast works</h3>
        <ul className="method-list">
          <li><strong>Forecast:</strong> {data.method.forecast} — recent days count more, so rising or falling demand is picked up quickly.</li>
          <li><strong>Safety stock:</strong> {data.method.safetyStock}.</li>
          <li><strong>Reorder point:</strong> {data.method.reorderPoint}. When stock hits this level, order now or you risk running out before the supplier delivers.</li>
          <li><strong>Suggested order:</strong> {data.method.suggestedOrder}.</li>
          <li><strong>EOQ (economic order quantity):</strong> {data.method.eoq} — the order size that balances ordering cost against storage cost.</li>
        </ul>
        <div className="toolbar inline">
          <label>
            Show{" "}
            <select aria-label="Filter by risk" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="ALL">all products</option>
              <option value="OUT_OF_STOCK">out of stock</option>
              <option value="SHORTAGE_RISK">shortage risk</option>
              <option value="OVERSTOCK">overstock</option>
              <option value="HEALTHY">healthy</option>
            </select>
          </label>
          <a className="btn btn-small" href="/api/reports/demand.csv" download>⬇ Export forecast CSV</a>
        </div>
      </section>

      <section className="card table-card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th><th>Stock</th><th>Avg daily demand</th><th>Forecast / day</th>
                <th>Safety stock</th><th>Reorder point</th><th>EOQ</th><th>Suggested order</th>
                <th>Days of stock left</th><th>Risk</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.product.id}>
                  <td><strong>{i.product.name}</strong><small className="cell-sub">{i.product.sku} · {i.product.supplierName ?? "no supplier"}</small></td>
                  <td><strong>{i.product.stock}</strong> {i.product.unit}</td>
                  <td>{i.averageDailyDemand}</td>
                  <td>{i.forecastDailyDemand}</td>
                  <td>{i.safetyStock}</td>
                  <td>{i.reorderPoint}</td>
                  <td>{i.economicOrderQuantity}</td>
                  <td>{i.suggestedOrderQuantity > 0 ? <strong>{i.suggestedOrderQuantity} {i.product.unit}</strong> : "—"}</td>
                  <td>{i.daysOfStockLeft === null ? "—" : Math.round(i.daysOfStockLeft)}</td>
                  <td><RiskBadge risk={i.risk} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {items.length === 0 && <p className="muted pad">No products in this group.</p>}
      </section>
    </div>
  );
}

interface InventoryReport {
  totalProducts: number;
  totalUnits: number;
  totalCostValue: number;
  totalSaleValue: number;
  items: Product[];
}
interface SalesReport {
  days: number;
  totalRevenue: number;
  totalInvoices: number;
  byDay: { day: string; invoices: number; revenue: number }[];
  byCategory: { category: string; units: number; revenue: number }[];
}

function ReportsPage() {
  const [days, setDays] = useState(30);
  const inventory = useLoad(() => api.get<InventoryReport>("/api/reports/inventory"));
  const sales = useLoad(() => api.get<SalesReport>(`/api/reports/sales?days=${days}`), [days]);
  const maxCategory = Math.max(...(sales.data?.byCategory.map((c) => c.revenue) ?? [1]), 1);
  return (
    <div className="page">
      <div className="kpi-grid">
        <div className="kpi"><span>Inventory value (cost)</span><strong>{pkr(inventory.data?.totalCostValue ?? 0)}</strong><small>{inventory.data?.totalUnits ?? 0} units in stock</small></div>
        <div className="kpi"><span>Inventory value (sale price)</span><strong>{pkr(inventory.data?.totalSaleValue ?? 0)}</strong><small>if everything sells</small></div>
        <div className="kpi good"><span>Sales revenue ({days} days)</span><strong>{pkr(sales.data?.totalRevenue ?? 0)}</strong><small>{sales.data?.totalInvoices ?? 0} invoices</small></div>
        <div className="kpi"><span>Average daily sales</span><strong>{pkr((sales.data?.totalRevenue ?? 0) / days)}</strong><small>over the selected period</small></div>
      </div>

      <section className="card">
        <h3>Export reports (CSV — opens in Excel)</h3>
        <div className="export-row">
          <a className="btn" href="/api/reports/inventory.csv" download>⬇ Inventory valuation</a>
          <a className="btn" href="/api/reports/low-stock.csv" download>⬇ Low-stock list</a>
          <a className="btn" href={`/api/reports/sales.csv?days=${days}`} download>⬇ Sales detail ({days} days)</a>
          <a className="btn" href="/api/reports/demand.csv" download>⬇ Demand forecast</a>
        </div>
        <label className="period-picker">
          Sales period{" "}
          <select aria-label="Sales report period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
      </section>

      <div className="grid-2">
        <section className="card">
          <h3>Sales by category ({days} days)</h3>
          {sales.loading ? <p className="muted">Loading…</p> : (
            <div className="bar-list">
              {(sales.data?.byCategory ?? []).map((c) => (
                <div className="bar-row" key={c.category}>
                  <span className="bar-label">{c.category}<small>{c.units} units</small></span>
                  <div className="bar-track"><div className="bar-fill alt" style={{ width: `${(c.revenue / maxCategory) * 100}%` }} /></div>
                  <span className="bar-value">{pkr(c.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="card table-card">
          <h3 className="pad-x">Daily sales</h3>
          <div className="table-wrap scroll-y">
            <table>
              <thead><tr><th>Date</th><th>Invoices</th><th>Revenue</th></tr></thead>
              <tbody>
                {[...(sales.data?.byDay ?? [])].reverse().map((d) => (
                  <tr key={d.day}><td>{formatDate(d.day)}</td><td>{d.invoices}</td><td><strong>{pkr(d.revenue)}</strong></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="card table-card">
        <h3 className="pad-x">Inventory valuation</h3>
        <div className="table-wrap scroll-y">
          <table>
            <thead><tr><th>Product</th><th>Category</th><th>Stock</th><th>Cost</th><th>Stock value</th><th>Status</th></tr></thead>
            <tbody>
              {(inventory.data?.items ?? []).map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong><small className="cell-sub">{p.sku}</small></td>
                  <td>{p.categoryName}</td>
                  <td>{p.stock} {p.unit}</td>
                  <td>{pkr(p.costPrice)}</td>
                  <td><strong>{pkr(p.stockValue)}</strong></td>
                  <td><StatusBadge status={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ManagePage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const categories = useLoad(() => api.get<Category[]>("/api/categories"));
  const subcategories = useLoad(() => api.get<Subcategory[]>("/api/subcategories"));
  const brands = useLoad(() => api.get<Brand[]>("/api/brands"));
  const suppliers = useLoad(() => api.get<Supplier[]>("/api/suppliers"));
  const [subForm, setSubForm] = useState({ categoryId: "", name: "" });
  const [brandName, setBrandName] = useState("");
  const [catForm, setCatForm] = useState({ name: "", description: "" });
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [supForm, setSupForm] = useState({ name: "", contactPerson: "", phone: "", email: "", address: "", leadTimeDays: "3" });
  const [editingSup, setEditingSup] = useState<Supplier | null>(null);

  const submitCategory = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (editingCat) {
        await api.put(`/api/categories/${editingCat.id}`, catForm);
        toast(`Category "${catForm.name}" updated.`);
      } else {
        await api.post("/api/categories", catForm);
        toast(`Category "${catForm.name}" added.`);
      }
      setCatForm({ name: "", description: "" });
      setEditingCat(null);
      void categories.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save category", false);
    }
  };

  const submitSupplier = async (e: FormEvent) => {
    e.preventDefault();
    const body = { ...supForm, leadTimeDays: Number(supForm.leadTimeDays) || 0 };
    try {
      if (editingSup) {
        await api.put(`/api/suppliers/${editingSup.id}`, body);
        toast(`Supplier "${body.name}" updated.`);
      } else {
        await api.post("/api/suppliers", body);
        toast(`Supplier "${body.name}" added.`);
      }
      setSupForm({ name: "", contactPerson: "", phone: "", email: "", address: "", leadTimeDays: "3" });
      setEditingSup(null);
      void suppliers.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save supplier", false);
    }
  };

  return (
    <div className="page">
    <div className="grid-2 align-start">
      <section className="card">
        <h3>Categories</h3>
        <ul className="plain-list">
          {(categories.data ?? []).map((c) => (
            <li key={c.id}>
              <span><strong>{c.name}</strong><small>{c.description || "—"} · {c.product_count} products</small></span>
              <button className="btn btn-small" onClick={() => { setEditingCat(c); setCatForm({ name: c.name, description: c.description }); }}>Edit</button>
            </li>
          ))}
        </ul>
        <form className="form-grid single" onSubmit={submitCategory}>
          <h4>{editingCat ? `Edit category` : "Add category"}</h4>
          <Field label="Name *"><input required value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} /></Field>
          <Field label="Description"><input value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} /></Field>
          <div className="form-actions">
            {editingCat && <button type="button" className="btn" onClick={() => { setEditingCat(null); setCatForm({ name: "", description: "" }); }}>Cancel</button>}
            <button type="submit" className="btn btn-primary">{editingCat ? "Save category" : "Add category"}</button>
          </div>
        </form>
      </section>

      <section className="card">
        <h3>Suppliers</h3>
        <ul className="plain-list">
          {(suppliers.data ?? []).map((s) => (
            <li key={s.id}>
              <span>
                <strong>{s.name}</strong>
                <small>{s.contactPerson}{s.phone ? ` · ${s.phone}` : ""} · lead time {s.leadTimeDays} days · {s.productCount} products</small>
              </span>
              <button
                className="btn btn-small"
                onClick={() => {
                  setEditingSup(s);
                  setSupForm({ name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, address: s.address, leadTimeDays: String(s.leadTimeDays) });
                }}
              >Edit</button>
            </li>
          ))}
        </ul>
        <form className="form-grid single" onSubmit={submitSupplier}>
          <h4>{editingSup ? "Edit supplier" : "Add supplier"}</h4>
          <Field label="Supplier name *"><input required value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} /></Field>
          <Field label="Contact person"><input value={supForm.contactPerson} onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })} /></Field>
          <Field label="Phone"><input value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} /></Field>
          <Field label="Email"><input type="email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} /></Field>
          <Field label="Address"><input value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} /></Field>
          <Field label="Lead time (days) — used by demand forecast">
            <input type="number" min="0" max="90" step="1" value={supForm.leadTimeDays} onChange={(e) => setSupForm({ ...supForm, leadTimeDays: e.target.value })} />
          </Field>
          <div className="form-actions">
            {editingSup && <button type="button" className="btn" onClick={() => { setEditingSup(null); setSupForm({ name: "", contactPerson: "", phone: "", email: "", address: "", leadTimeDays: "3" }); }}>Cancel</button>}
            <button type="submit" className="btn btn-primary">{editingSup ? "Save supplier" : "Add supplier"}</button>
          </div>
        </form>
      </section>
    </div>
    <div className="grid-2 align-start">
      <section className="card">
        <h3>Subcategories</h3>
        <p className="muted small">Example: Beverages › Cold Drinks, Groceries &amp; Staples › Spices.</p>
        <ul className="plain-list">
          {(subcategories.data ?? []).map((sc) => (
            <li key={sc.id}>
              <span><strong>{sc.categoryName} › {sc.name}</strong><small>{sc.productCount ?? 0} products</small></span>
            </li>
          ))}
        </ul>
        <form
          className="form-grid single"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.post("/api/subcategories", { categoryId: Number(subForm.categoryId), name: subForm.name.trim() });
              toast(`Subcategory "${subForm.name.trim()}" added.`);
              setSubForm({ categoryId: "", name: "" });
              void subcategories.reload();
            } catch (err) {
              toast(err instanceof Error ? err.message : "Could not add subcategory", false);
            }
          }}
        >
          <h4>Add subcategory</h4>
          <Field label="Category *">
            <select required value={subForm.categoryId} onChange={(e) => setSubForm({ ...subForm, categoryId: e.target.value })}>
              <option value="">Choose category…</option>
              {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Subcategory name *">
            <input required value={subForm.name} onChange={(e) => setSubForm({ ...subForm, name: e.target.value })} placeholder="e.g. Cold Drinks" />
          </Field>
          <div className="form-actions"><button type="submit" className="btn btn-primary">Add subcategory</button></div>
        </form>
      </section>
      <section className="card">
        <h3>Brands</h3>
        <p className="muted small">Example: Pepsi, Coca-Cola, Tapal, Colgate.</p>
        <ul className="plain-list">
          {(brands.data ?? []).map((b) => (
            <li key={b.id}>
              <span><strong>{b.name}</strong><small>{b.productCount ?? 0} products</small></span>
            </li>
          ))}
        </ul>
        <form
          className="form-grid single"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.post("/api/brands", { name: brandName.trim() });
              toast(`Brand "${brandName.trim()}" added.`);
              setBrandName("");
              void brands.reload();
            } catch (err) {
              toast(err instanceof Error ? err.message : "Could not add brand", false);
            }
          }}
        >
          <h4>Add brand</h4>
          <Field label="Brand name *">
            <input required value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="e.g. Pepsi" />
          </Field>
          <div className="form-actions"><button type="submit" className="btn btn-primary">Add brand</button></div>
        </form>
      </section>
    </div>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [toastState, setToastState] = useState<{ msg: string; ok: boolean } | null>(null);

  const toast = useCallback((msg: string, ok = true) => {
    setToastState({ msg, ok });
    window.setTimeout(() => setToastState(null), 4500);
  }, []);

  const titles: Record<Page, [string, string]> = {
    dashboard: ["Dashboard", "Your store at a glance — stock, sales and forecast alerts"],
    inventory: ["Inventory", "Products, stock levels, prices and expiry dates"],
    scan: ["Scan & Add Stock", "Scan a barcode or crate, say or type the quantity, confirm — stock is registered automatically"],
    pos: ["Point of Sale", "Ring up a sale; stock updates automatically"],
    orders: ["Purchase Orders", "Order from suppliers and receive stock into inventory"],
    demand: ["Demand Optimization", "Forecasts, reorder points and suggested order quantities from real sales history"],
    reports: ["Reports", "Inventory valuation, sales analysis and CSV exports"],
    manage: ["Categories, Subcategories, Brands & Suppliers", "Organise products — e.g. Beverages › Cold Drinks › Pepsi — and the suppliers you buy from"],
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">S</span>
          <div>
            <strong>StoreIQ</strong>
            <small>Inventory & Demand Optimization</small>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {NAV.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? "nav-item active" : "nav-item"}
              onClick={() => setPage(item.id)}
              aria-current={page === item.id ? "page" : undefined}
            >
              <span aria-hidden="true">{item.icon}</span> {item.label}
            </button>
          ))}
        </nav>
        <p className="sidebar-foot">
          General Store Inventory &<br />Demand Optimization System
          <small>Core internship project · Monosoft Technologies</small>
        </p>
      </aside>

      <main className="main">
        <header className="page-head">
          <h1>{titles[page][0]}</h1>
          <p>{titles[page][1]}</p>
        </header>
        {page === "dashboard" && <DashboardPage go={setPage} />}
        {page === "inventory" && <InventoryPage toast={toast} />}
        {page === "scan" && <ScanPage toast={toast} />}
        {page === "pos" && <PosPage toast={toast} />}
        {page === "orders" && <OrdersPage toast={toast} />}
        {page === "demand" && <DemandPage />}
        {page === "reports" && <ReportsPage />}
        {page === "manage" && <ManagePage toast={toast} />}
      </main>

      {toastState && (
        <div className={toastState.ok ? "toast toast-ok" : "toast toast-error"} role="status">
          {toastState.msg}
        </div>
      )}
    </div>
  );
}
