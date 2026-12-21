import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  api,
  pkr,
  type Brand,
  type Category,
  type Product,
  type Subcategory,
  type Supplier,
} from "./api";
import { crateUnits, parseSpokenQuantity } from "../shared/scan";
import PhotoScan from "./PhotoScan";

interface LookupResult {
  found: boolean;
  barcode: string;
  matchType: "UNIT" | "CRATE" | null;
  product: Product | null;
}

const DEMO_BARCODES = [
  { code: "5449000000996", label: "Coca-Cola 1.5L (single bottle)" },
  { code: "5449000001009", label: "Coca-Cola crate of 24" },
  { code: "4060800101234", label: "Pepsi 1.5L (single bottle)" },
  { code: "8964000012345", label: "Lay's Chips Masala" },
  { code: "8964000023456", label: "Tapal Danedar Tea 950g" },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function BarcodeScanPage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const [barcode, setBarcode] = useState("");
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [mode, setMode] = useState<"UNITS" | "CRATES">("UNITS");
  const [quantity, setQuantity] = useState("1");
  const [crates, setCrates] = useState("1");
  const [loose, setLoose] = useState("0");
  const [busy, setBusy] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [lastAdded, setLastAdded] = useState<string>("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopCameraRef = useRef<(() => void) | null>(null);

  const product = lookup?.product ?? null;
  const unitsToAdd = (() => {
    if (!product) return 0;
    try {
      return mode === "CRATES"
        ? crateUnits(Number(crates) || 0, product.packSize || 1, Number(loose) || 0)
        : Math.max(0, Number(quantity) || 0);
    } catch {
      return 0;
    }
  })();

  const doLookup = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) {
      toast("Enter or scan a barcode first.", false);
      return;
    }
    setBusy(true);
    setLastAdded("");
    try {
      const result = await api.get<LookupResult>(`/api/products/barcode/${encodeURIComponent(trimmed)}`);
      setLookup(result);
      setBarcode(trimmed);
      if (result.found && result.product) {
        // A crate barcode means the user is holding a whole crate.
        setMode(result.matchType === "CRATE" ? "CRATES" : "UNITS");
        setQuantity("1");
        setCrates("1");
        setLoose("0");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Barcode lookup failed", false);
    } finally {
      setBusy(false);
    }
  };

  const stopCamera = () => {
    stopCameraRef.current?.();
    stopCameraRef.current = null;
    setCameraOn(false);
  };

  useEffect(() => () => stopCameraRef.current?.(), []);

  const startCamera = async () => {
    setCameraError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      setCameraOn(true);
      // Wait a tick for the <video> element to mount.
      await new Promise((r) => setTimeout(r, 50));
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      video.srcObject = stream;
      await video.play();

      const onDetected = (code: string) => {
        stopCamera();
        void doLookup(code);
      };

      const Detector = (window as unknown as { BarcodeDetector?: new (opts?: object) => { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      if (Detector) {
        const detector = new Detector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39"] });
        let active = true;
        const tick = async () => {
          if (!active) return;
          try {
            const codes = await detector.detect(video);
            if (codes.length > 0 && codes[0].rawValue) {
              onDetected(codes[0].rawValue);
              return;
            }
          } catch {
            /* keep scanning */
          }
          requestAnimationFrame(() => void tick());
        };
        stopCameraRef.current = () => {
          active = false;
          stream.getTracks().forEach((t) => t.stop());
        };
        void tick();
      } else {
        // Fallback for browsers without BarcodeDetector (e.g. Safari/Firefox).
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoElement(video, (result) => {
          if (result) onDetected(result.getText());
        });
        stopCameraRef.current = () => {
          controls.stop();
          stream.getTracks().forEach((t) => t.stop());
        };
      }
    } catch (err) {
      setCameraOn(false);
      setCameraError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission was denied. You can allow camera access in your browser settings, or simply type the barcode below — typing always works."
          : "Camera could not be started on this device. Type the barcode below instead — typing always works.",
      );
    }
  };

  const listenForQuantity = () => {
    const Recognition =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    if (!Recognition) {
      toast("Voice input is not supported in this browser. Type the quantity instead.", false);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    setListening(true);
    setHeard("");
    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      const transcript = event.results[0][0].transcript;
      setHeard(transcript);
      const parsed = parseSpokenQuantity(transcript);
      if (parsed === null || parsed <= 0) {
        toast(`I heard "${transcript}" but could not find a quantity. Please type it.`, false);
      } else if (mode === "CRATES") {
        setCrates(String(parsed));
        toast(`Heard ${parsed} crate(s). Check the total, then confirm.`);
      } else {
        setQuantity(String(parsed));
        toast(`Heard quantity ${parsed}. Check it, then confirm to add stock.`);
      }
    };
    recognition.onerror = () => {
      setListening(false);
      toast("Voice input stopped or was blocked. Type the quantity instead.", false);
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const confirmAdd = async () => {
    if (!product) return;
    if (unitsToAdd <= 0) {
      toast("Quantity must be at least 1 before adding stock.", false);
      return;
    }
    setBusy(true);
    try {
      const result = await api.post<{ unitsAdded: number; previousStock: number; product: Product }>(
        "/api/scan/stock-in",
        mode === "CRATES"
          ? { productId: product.id, mode, crates: Number(crates) || 0, looseUnits: Number(loose) || 0 }
          : { productId: product.id, mode, quantity: Number(quantity) || 0 },
      );
      const message = `Added ${result.unitsAdded} ${result.product.unit} of ${result.product.name}. Stock: ${result.previousStock} → ${result.product.stock}.`;
      setLastAdded(message);
      toast(message);
      setLookup({ found: true, barcode, matchType: lookup?.matchType ?? "UNIT", product: result.product });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add stock", false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <section className="card">
        <h3>1 · Scan or type a barcode</h3>
        <p className="muted">
          Scan a single product, or scan the barcode on a whole crate — the system
          recognises the product, its brand and category, and how many units are in
          a crate. Nothing is added to stock until you confirm the quantity.
        </p>
        <div className="scan-row">
          <input
            aria-label="Barcode"
            placeholder="Type barcode, e.g. 5449000000996"
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void doLookup(barcode); }}
          />
          <button className="btn btn-primary" disabled={busy} onClick={() => void doLookup(barcode)}>
            {busy ? "Looking up…" : "Look up"}
          </button>
          {cameraOn ? (
            <button className="btn" onClick={stopCamera}>Stop camera</button>
          ) : (
            <button className="btn" onClick={() => void startCamera()}>📷 Scan with camera</button>
          )}
        </div>
        {cameraError && <p className="error-box" style={{ marginTop: "0.8rem" }}>{cameraError}</p>}
        {cameraOn && (
          <div className="camera-box">
            <video ref={videoRef} playsInline muted aria-label="Camera barcode scanner" />
            <p className="muted small">Point the camera at a barcode. It will be recognised automatically.</p>
          </div>
        )}
        <div className="demo-barcodes">
          <span className="muted small">Try a demo barcode:</span>
          {DEMO_BARCODES.map((d) => (
            <button key={d.code} className="btn btn-small" onClick={() => void doLookup(d.code)}>
              {d.label} · {d.code}
            </button>
          ))}
        </div>
      </section>

      {lookup && !lookup.found && (
        <UnknownBarcodeForm
          barcode={lookup.barcode}
          onSaved={(saved) => {
            setLookup({ found: true, barcode: lookup.barcode, matchType: "UNIT", product: saved });
            toast(`"${saved.name}" saved with barcode ${lookup.barcode}. Next time this barcode is scanned, it will be recognised automatically.`);
          }}
          onError={(msg) => toast(msg, false)}
        />
      )}

      {product && (
        <section className="card">
          <h3>2 · Confirm quantity to add</h3>
          <div className="product-card">
            <div>
              <strong className="product-card-name">{product.name}</strong>
              <small>
                {product.brandName ?? "No brand"} · {product.categoryName}
                {product.subcategoryName ? ` › ${product.subcategoryName}` : ""} · SKU {product.sku}
              </small>
              <small>
                Barcode {product.barcode || "—"}
                {product.crateBarcode ? ` · Crate barcode ${product.crateBarcode}` : ""} · {product.packSize} {product.unit} per crate/pack
              </small>
            </div>
            <div className="product-card-stock">
              <span>Current stock</span>
              <strong>{product.stock} {product.unit}</strong>
              <small>Sale price {pkr(product.salePrice)}</small>
            </div>
          </div>
          {lookup?.matchType === "CRATE" && (
            <p className="info-box">📦 That was a <strong>crate barcode</strong> — one crate holds {product.packSize} {product.unit}. Enter how many crates you have.</p>
          )}

          <div className="mode-toggle" role="tablist" aria-label="Quantity mode">
            <button className={mode === "UNITS" ? "btn btn-primary" : "btn"} onClick={() => setMode("UNITS")}>Single units</button>
            <button className={mode === "CRATES" ? "btn btn-primary" : "btn"} onClick={() => setMode("CRATES")}>Crates / packs</button>
          </div>

          {mode === "UNITS" ? (
            <div className="qty-row">
              <button className="btn qty-btn" aria-label="Decrease quantity" onClick={() => setQuantity(String(Math.max(0, (Number(quantity) || 0) - 1)))}>−</button>
              <Field label={`Quantity (${product.unit})`}>
                <input type="number" min="0" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </Field>
              <button className="btn qty-btn" aria-label="Increase quantity" onClick={() => setQuantity(String((Number(quantity) || 0) + 1))}>+</button>
              <button className="btn" onClick={listenForQuantity} disabled={listening}>
                {listening ? "🎙 Listening… say the quantity" : "🎙 Say quantity"}
              </button>
            </div>
          ) : (
            <div className="qty-row">
              <Field label={`Number of crates (× ${product.packSize} ${product.unit})`}>
                <input type="number" min="0" step="1" value={crates} onChange={(e) => setCrates(e.target.value)} />
              </Field>
              <Field label="Extra loose units">
                <input type="number" min="0" step="1" value={loose} onChange={(e) => setLoose(e.target.value)} />
              </Field>
              <button className="btn" onClick={listenForQuantity} disabled={listening}>
                {listening ? "🎙 Listening… say crates" : "🎙 Say crates"}
              </button>
            </div>
          )}
          {heard && <p className="muted small">Heard: “{heard}” — please check the quantity before confirming.</p>}
          <p className="muted small">
            Voice example: tap “Say quantity” and say <em>“I have 26 of these”</em> — the number is
            filled in for you to confirm. Typing always works if voice is unavailable.
          </p>

          <div className="confirm-row">
            <p>
              Adding <strong>{unitsToAdd} {product.unit}</strong>
              {mode === "CRATES" && ` (${crates || 0} crates × ${product.packSize} + ${loose || 0} loose)`}
              {" "}→ new stock will be <strong>{product.stock + unitsToAdd} {product.unit}</strong>
            </p>
            <button className="btn btn-primary btn-block" disabled={busy || unitsToAdd <= 0} onClick={() => void confirmAdd()}>
              {busy ? "Adding…" : `✓ Confirm — add ${unitsToAdd} ${product.unit} to stock`}
            </button>
          </div>
          {lastAdded && <p className="info-box">✅ {lastAdded}</p>}
          <p className="muted small">
            About photo counting: counting items from a photo of a crate is only an estimate and can
            miscount hidden items, so this system does not register stock from a photo alone. The
            reliable automatic path is the crate barcode + pack-size calculation above, with your
            confirmation before anything is added.
          </p>
        </section>
      )}
    </div>
  );
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
}
interface SpeechRecognitionEventLike {
  results: { [index: number]: { [index: number]: { transcript: string } } };
}

function UnknownBarcodeForm({
  barcode,
  onSaved,
  onError,
}: {
  barcode: string;
  onSaved: (product: Product) => void;
  onError: (msg: string) => void;
}) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [form, setForm] = useState({
    name: "",
    sku: "",
    categoryId: "",
    newCategory: "",
    subcategoryId: "",
    newSubcategory: "",
    brandId: "",
    newBrand: "",
    supplierId: "",
    costPrice: "",
    salePrice: "",
    stock: "0",
    reorderLevel: "10",
    unit: "pcs",
    packSize: "1",
    crateBarcode: "",
  });
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const [cats, subs, brs, sups] = await Promise.all([
          api.get<Category[]>("/api/categories"),
          api.get<Subcategory[]>("/api/subcategories"),
          api.get<Brand[]>("/api/brands"),
          api.get<Supplier[]>("/api/suppliers"),
        ]);
        setCategories(cats);
        setSubcategories(subs);
        setBrands(brs);
        setSuppliers(sups);
        setForm((f) => ({ ...f, categoryId: cats[0] ? String(cats[0].id) : "" }));
      } catch {
        /* form still usable with new-category fields */
      }
    })();
  }, []);

  const visibleSubcategories = subcategories.filter(
    (s) => String(s.categoryId) === form.categoryId,
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      let categoryId = Number(form.categoryId);
      if (form.newCategory.trim()) {
        const created = await api.post<Category>("/api/categories", { name: form.newCategory.trim() });
        categoryId = created.id;
      }
      if (!categoryId) throw new Error("Choose or create a category");
      let subcategoryId: number | null = form.subcategoryId ? Number(form.subcategoryId) : null;
      if (form.newSubcategory.trim()) {
        const created = await api.post<Subcategory>("/api/subcategories", {
          categoryId,
          name: form.newSubcategory.trim(),
        });
        subcategoryId = created.id;
      }
      let brandId: number | null = form.brandId ? Number(form.brandId) : null;
      if (form.newBrand.trim()) {
        const created = await api.post<Brand>("/api/brands", { name: form.newBrand.trim() });
        brandId = created.id;
      }
      const saved = await api.post<Product>("/api/products", {
        sku: form.sku.trim() || `SCAN-${barcode.slice(-6)}`,
        barcode,
        crateBarcode: form.crateBarcode.trim(),
        name: form.name.trim(),
        categoryId,
        subcategoryId,
        brandId,
        supplierId: form.supplierId ? Number(form.supplierId) : null,
        costPrice: Number(form.costPrice) || 0,
        salePrice: Number(form.salePrice) || 0,
        stock: Number(form.stock) || 0,
        reorderLevel: Number(form.reorderLevel) || 0,
        unit: form.unit.trim() || "pcs",
        packSize: Number(form.packSize) || 1,
      });
      onSaved(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save product";
      setError(message);
      onError(message);
    }
  };

  return (
    <section className="card">
      <h3>{barcode ? "New barcode — add this product once" : "Add a new product manually"}</h3>
      <p className="muted">
{barcode ? (
          <>Barcode <strong>{barcode}</strong> is not in the system yet. Fill in the product
          details once; after saving, this barcode will be recognised automatically every time.</>
        ) : (
          <>Fill in the product details manually, including category, subcategory, brand,
          prices and quantity.</>
        )}
      </p>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Product name *">
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Pepsi 1.5L" />
        </Field>
        <Field label="SKU (leave blank to auto-generate)">
          <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
        </Field>
        <Field label="Category">
          <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value, subcategoryId: "" })}>
            <option value="">Choose category…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="…or create a new category">
          <input value={form.newCategory} onChange={(e) => setForm({ ...form, newCategory: e.target.value })} placeholder="New category name" />
        </Field>
        <Field label="Subcategory">
          <select value={form.subcategoryId} onChange={(e) => setForm({ ...form, subcategoryId: e.target.value })}>
            <option value="">Choose subcategory…</option>
            {visibleSubcategories.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="…or create a new subcategory">
          <input value={form.newSubcategory} onChange={(e) => setForm({ ...form, newSubcategory: e.target.value })} placeholder="e.g. Cold Drinks" />
        </Field>
        <Field label="Brand">
          <select value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
            <option value="">Choose brand…</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </Field>
        <Field label="…or create a new brand">
          <input value={form.newBrand} onChange={(e) => setForm({ ...form, newBrand: e.target.value })} placeholder="e.g. Pepsi" />
        </Field>
        <Field label="Supplier">
          <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
            <option value="">No supplier</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Unit">
          <input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="pcs, bottle, kg…" />
        </Field>
        <Field label="Cost price (PKR) *">
          <input required type="number" min="0" step="any" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} />
        </Field>
        <Field label="Sale price (PKR) *">
          <input required type="number" min="0" step="any" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} />
        </Field>
        <Field label="Quantity you have now *">
          <input required type="number" min="0" step="1" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
        </Field>
        <Field label="Reorder level">
          <input type="number" min="0" step="1" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
        </Field>
        <Field label="Units per crate / pack">
          <input type="number" min="1" step="1" value={form.packSize} onChange={(e) => setForm({ ...form, packSize: e.target.value })} />
        </Field>
        <Field label="Crate barcode (optional)">
          <input value={form.crateBarcode} onChange={(e) => setForm({ ...form, crateBarcode: e.target.value })} placeholder="Barcode printed on the crate" />
        </Field>
        {error && <p className="error-box span-2">{error}</p>}
        <div className="form-actions span-2">
          <button type="submit" className="btn btn-primary">Save product with this barcode</button>
        </div>
      </form>
    </section>
  );
}


function ManualEntryPage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [showNew, setShowNew] = useState(false);
  const [done, setDone] = useState("");

  useEffect(() => {
    void api
      .get<{ items: Product[] }>("/api/products?pageSize=100&sort=name")
      .then((r) => setProducts(r.items))
      .catch(() => undefined);
  }, []);

  const visible = products.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.sku.toLowerCase().includes(search.toLowerCase()) ||
      (p.brandName ?? "").toLowerCase().includes(search.toLowerCase()),
  );
  const selected = products.find((p) => String(p.id) === productId);

  const addStock = async () => {
    if (!selected) {
      toast("Choose a product first.", false);
      return;
    }
    const qty = Number(quantity) || 0;
    if (qty <= 0) {
      toast("Quantity must be at least 1.", false);
      return;
    }
    try {
      const result = await api.post<{ unitsAdded: number; previousStock: number; product: Product }>(
        "/api/stock-movements",
        { productId: selected.id, type: "IN", quantity: qty, reason: "Manual stock entry" },
      );
      const message = `Added ${qty} ${result.product.unit} to ${result.product.name}. Stock: ${selected.stock} → ${result.product.stock}.`;
      setDone(message);
      toast(message);
      setProducts((prev) => prev.map((p) => (p.id === result.product.id ? result.product : p)));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add stock", false);
    }
  };

  return (
    <div className="page">
      <section className="card">
        <h3>Add stock manually</h3>
        <p className="muted">No camera needed — search for the product, type the quantity, confirm.</p>
        <div className="form-grid">
          <Field label="Search product">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, SKU or brand…" />
          </Field>
          <Field label="Product">
            <select value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">Choose product…</option>
              {visible.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.categoryName}{p.subcategoryName ? ` › ${p.subcategoryName}` : ""}{p.brandName ? ` · ${p.brandName}` : ""} (stock {p.stock})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Quantity to add">
            <div className="qty-inline">
              <button type="button" className="btn btn-small" aria-label="Decrease quantity" onClick={() => setQuantity(String(Math.max(0, (Number(quantity) || 0) - 1)))}>−</button>
              <input type="number" min="0" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              <button type="button" className="btn btn-small" aria-label="Increase quantity" onClick={() => setQuantity(String((Number(quantity) || 0) + 1))}>+</button>
            </div>
          </Field>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void addStock()}>
              ✓ Confirm — add {quantity || 0}{selected ? ` to ${selected.name}` : ""}
            </button>
          </div>
        </div>
        {done && <p className="info-box" style={{ marginTop: "0.8rem" }}>✅ {done}</p>}
        <p className="muted">
          Product not in the list?{" "}
          <button className="btn btn-ghost" onClick={() => setShowNew((v) => !v)}>
            {showNew ? "Hide new-product form" : "Add a new product manually →"}
          </button>
        </p>
      </section>
      {showNew && (
        <UnknownBarcodeForm
          barcode=""
          onSaved={(saved) => {
            toast(`"${saved.name}" added manually in ${saved.categoryName}${saved.subcategoryName ? ` › ${saved.subcategoryName}` : ""} with ${saved.stock} in stock.`);
            setProducts((prev) => [...prev, saved]);
            setProductId(String(saved.id));
            setShowNew(false);
          }}
          onError={(msg) => toast(msg, false)}
        />
      )}
    </div>
  );
}

export default function ScanPage({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const [method, setMethod] = useState<"manual" | "barcode" | "photo">("barcode");
  return (
    <div className="page">
      <div className="method-tabs" role="tablist" aria-label="How do you want to add stock?">
        <button role="tab" aria-selected={method === "manual"} className={method === "manual" ? "method-tab active" : "method-tab"} onClick={() => setMethod("manual")}>
          ✍️ Manual entry
          <small>Type product and quantity yourself</small>
        </button>
        <button role="tab" aria-selected={method === "barcode"} className={method === "barcode" ? "method-tab active" : "method-tab"} onClick={() => setMethod("barcode")}>
          📷 Barcode scan
          <small>Scan product or crate barcode</small>
        </button>
        <button role="tab" aria-selected={method === "photo"} className={method === "photo" ? "method-tab active" : "method-tab"} onClick={() => setMethod("photo")}>
          🤖 Product photo scan (AI)
          <small>Photograph the product — no barcode needed</small>
        </button>
      </div>
      {method === "manual" && <ManualEntryPage toast={toast} />}
      {method === "barcode" && <BarcodeScanPage toast={toast} />}
      {method === "photo" && <PhotoScan toast={toast} />}
    </div>
  );
}
