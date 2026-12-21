import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  pkr,
  type Brand,
  type Category,
  type Product,
  type Subcategory,
} from "./api";
import {
  isLowConfidence,
  mapModelPredictions,
  mapOcrText,
  mergeSuggestions,
  validateImageDataUrl,
  type IdentificationSuggestion,
} from "../shared/product-recognition";
import { parseSpokenQuantity } from "../shared/scan";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

interface ProductList {
  items: Product[];
}

export default function PhotoScan({ toast }: { toast: (msg: string, ok?: boolean) => void }) {
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [identifying, setIdentifying] = useState(false);
  const [status, setStatus] = useState("");
  const [suggestions, setSuggestions] = useState<IdentificationSuggestion[]>([]);
  const [selected, setSelected] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [form, setForm] = useState({
    name: "",
    categoryId: "",
    subcategoryName: "",
    brandName: "",
    existingProductId: "",
    quantity: "1",
    costPrice: "",
    salePrice: "",
    unit: "pcs",
    packSize: "1",
  });
  const [listening, setListening] = useState(false);
  const [done, setDone] = useState("");
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [cats, subs, brs, prods] = await Promise.all([
          api.get<Category[]>("/api/categories"),
          api.get<Subcategory[]>("/api/subcategories"),
          api.get<Brand[]>("/api/brands"),
          api.get<ProductList>("/api/products?pageSize=100&sort=name"),
        ]);
        setCategories(cats);
        setSubcategories(subs);
        setBrands(brs);
        setProducts(prods.items);
      } catch {
        /* identification still works; form lists may be empty */
      }
    })();
  }, []);

  const applySuggestion = (suggestion: IdentificationSuggestion, productList = products) => {
    const category = categories.find(
      (c) => c.name.toLowerCase() === suggestion.categoryName.toLowerCase(),
    );
    // Auto-match an existing product by brand + subcategory, else by name words.
    const match =
      productList.find(
        (p) =>
          suggestion.brandName &&
          p.brandName?.toLowerCase() === suggestion.brandName.toLowerCase() &&
          p.subcategoryName?.toLowerCase() === suggestion.subcategoryName.toLowerCase(),
      ) ??
      productList.find((p) =>
        suggestion.productName
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => w.length > 3)
          .some((w) => p.name.toLowerCase().includes(w)),
      );
    setForm((f) => ({
      ...f,
      name: match ? match.name : suggestion.productName,
      categoryId: category ? String(category.id) : f.categoryId,
      subcategoryName: suggestion.subcategoryName,
      brandName: suggestion.brandName ?? "",
      existingProductId: match ? String(match.id) : "",
      unit: match ? match.unit : f.unit,
      packSize: match ? String(match.packSize) : f.packSize,
    }));
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast("Please choose a JPEG, PNG or WebP photo.", false);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast(`Photo is too large (${Math.round(file.size / 1024)} KB). Maximum is 2 MB — take a smaller photo.`, false);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImageDataUrl(String(reader.result));
      setSuggestions([]);
      setDone("");
      setStatus("Photo ready. Tap “Identify product”.");
    };
    reader.readAsDataURL(file);
  };

  const identify = async () => {
    if (!imageDataUrl) {
      toast("Take or upload a product photo first.", false);
      return;
    }
    const validation = validateImageDataUrl(imageDataUrl);
    if (!validation.ok) {
      toast(validation.error, false);
      return;
    }
    setIdentifying(true);
    setDone("");
    try {
      // 1) Optional server vision API (only if a key is configured).
      setStatus("Checking for a configured vision service…");
      let serverSuggestions: IdentificationSuggestion[] = [];
      try {
        const server = await api.post<{ configured: boolean; suggestions: IdentificationSuggestion[] }>(
          "/api/scan/identify",
          { imageDataUrl },
        );
        if (server.configured) serverSuggestions = server.suggestions;
      } catch {
        /* fall through to on-device identification */
      }

      // 2) On-device image model (MobileNet) — lazy-loaded only here.
      // If the model cannot load (e.g. no internet for the first download),
      // OCR below still runs so identification degrades gracefully.
      let modelSuggestions: IdentificationSuggestion[] = [];
      let modelError = "";
      try {
        setStatus("Loading on-device image model (first time may take a few seconds)…");
        const tf = await import("@tensorflow/tfjs");
        await tf.ready();
        const mobilenet = await import("@tensorflow-models/mobilenet");
        // Prefer locally downloaded weights (npm run setup:models) so the
        // model works offline; fall back to the TF.js CDN download.
        let model;
        try {
          model = await mobilenet.load({ version: 2, alpha: 1.0, modelUrl: `${window.location.origin}/models/mobilenet-v2/model.json` });
        } catch {
          model = await mobilenet.load({ version: 2, alpha: 1.0 });
        }
        const img = imgRef.current;
        if (!img) throw new Error("Photo preview is not ready yet");
        await img.decode().catch(() => undefined);
        setStatus("Identifying the product in the photo…");
        const predictions = await model.classify(img, 5);
        modelSuggestions = mapModelPredictions(predictions);
      } catch (err) {
        modelError = err instanceof Error ? err.message : "image model unavailable";
      }

      // 3) OCR of packaging text for brand/product words — lazy-loaded.
      setStatus("Reading text on the packaging (OCR)…");
      let ocrSuggestions: IdentificationSuggestion[] = [];
      let ocrText = "";
      try {
        const Tesseract = (await import("tesseract.js")).default;
        const worker = await Tesseract.createWorker("eng", undefined, {
          workerPath: `${window.location.origin}/vendor/tesseract/worker.min.js`,
          corePath: `${window.location.origin}/vendor/tesseract-core`,
          langPath: `${window.location.origin}/vendor/tessdata`,
          gzip: true,
        });
        const result = await worker.recognize(imageDataUrl);
        await worker.terminate();
        ocrText = result.data.text;
        ocrSuggestions = mapOcrText(ocrText);
      } catch {
        /* OCR is a supporting signal only */
      }

      const merged = mergeSuggestions(
        [...serverSuggestions, ...modelSuggestions],
        ocrSuggestions,
      );
      setSuggestions(merged);
      setSelected(0);
      if (merged.length > 0) {
        applySuggestion(merged[0]);
        setStatus(
          isLowConfidence(merged)
            ? "Low confidence — please check the suggestions and choose/correct the category yourself before confirming."
            : "Product identified. Check the details, enter quantity, then confirm.",
        );
      } else {
        setStatus(
          "Could not identify this product automatically. Choose the category and name yourself below — or use Barcode Scan for exact identification.",
        );
      }
      if (modelError) {
        setStatus((s) => `${s} (Image model could not load — ${modelError}. OCR result used instead; check your internet connection for the first model download.)`);
      }
      if (ocrText.trim()) {
        setStatus((s) => `${s} Packaging text read: “${ocrText.trim().replace(/\s+/g, " ").slice(0, 120)}”`);
      }
    } catch (err) {
      setStatus("");
      toast(
        `Identification failed: ${err instanceof Error ? err.message : "unknown error"}. You can still fill the form manually below, or use Barcode Scan.`,
        false,
      );
    } finally {
      setIdentifying(false);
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
    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      const parsed = parseSpokenQuantity(transcript);
      if (parsed && parsed > 0) {
        setForm((f) => ({ ...f, quantity: String(parsed) }));
        toast(`Heard quantity ${parsed}. Check it, then confirm.`);
      } else {
        toast(`I heard “${transcript}” but found no quantity. Please type it.`, false);
      }
    };
    recognition.onerror = () => {
      setListening(false);
      toast("Voice input stopped or was blocked. Type the quantity instead.", false);
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const confirm = async () => {
    const quantity = Number(form.quantity) || 0;
    if (quantity <= 0) {
      toast("Enter a quantity of at least 1.", false);
      return;
    }
    try {
      if (form.existingProductId) {
        const result = await api.post<{ unitsAdded: number; previousStock: number; product: Product }>(
          "/api/scan/stock-in",
          { productId: Number(form.existingProductId), mode: "UNITS", quantity },
        );
        if (imageDataUrl) {
          await api.post(`/api/products/${result.product.id}/image`, { imageDataUrl }).catch(() => undefined);
        }
        const message = `Added ${result.unitsAdded} ${result.product.unit} to ${result.product.name} (${result.product.categoryName}${result.product.subcategoryName ? ` › ${result.product.subcategoryName}` : ""}). Stock: ${result.previousStock} → ${result.product.stock}.`;
        setDone(message);
        toast(message);
        return;
      }

      if (!form.name.trim() || !form.categoryId) {
        toast("Product name and category are required for a new product.", false);
        return;
      }
      const categoryId = Number(form.categoryId);
      let subcategoryId: number | null = null;
      if (form.subcategoryName.trim()) {
        const sub = await api.post<Subcategory>("/api/subcategories", {
          categoryId,
          name: form.subcategoryName.trim(),
        });
        subcategoryId = sub.id;
      }
      let brandId: number | null = null;
      if (form.brandName.trim()) {
        const brand = await api.post<Brand>("/api/brands", { name: form.brandName.trim() });
        brandId = brand.id;
      }
      const saved = await api.post<Product>("/api/products", {
        sku: `PHOTO-${Date.now().toString().slice(-8)}`,
        barcode: "",
        name: form.name.trim(),
        categoryId,
        subcategoryId,
        brandId,
        costPrice: Number(form.costPrice) || 0,
        salePrice: Number(form.salePrice) || 0,
        stock: quantity,
        reorderLevel: 10,
        unit: form.unit.trim() || "pcs",
        packSize: Number(form.packSize) || 1,
      });
      let imageNote = "";
      if (imageDataUrl) {
        try {
          await api.post(`/api/products/${saved.id}/image`, { imageDataUrl });
          imageNote = " Photo saved as the product image.";
        } catch {
          imageNote = " Photo could not be saved as product image.";
        }
      }
      const message = `Created "${saved.name}" in ${saved.categoryName}${saved.subcategoryName ? ` › ${saved.subcategoryName}` : ""}${saved.brandName ? ` (${saved.brandName})` : ""} with ${saved.stock} ${saved.unit} in stock.${imageNote}`;
      setDone(message);
      toast(message);
      setProducts((prev) => [...prev, saved]);
      setForm((f) => ({ ...f, existingProductId: String(saved.id) }));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not register product", false);
    }
  };

  const existingProduct = products.find((p) => String(p.id) === form.existingProductId);
  const visibleSubcategories = subcategories.filter((s) => String(s.categoryId) === form.categoryId);

  return (
    <div className="page">
      <section className="card">
        <h3>Photograph the product — no barcode needed</h3>
        <p className="muted">
          Take a photo of a cold drink, water bottle, masala packet, soap or other
          general-store item. The app identifies it on this device (image model +
          reading the packaging text), fills in the category, and you confirm the
          quantity — say <em>“I have 26 of these”</em> or type it. Nothing is added
          until you confirm, so a wrong guess never enters your inventory.
        </p>
        <div className="scan-row">
          <label className="btn btn-primary file-btn">
            📷 Take / upload product photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              aria-label="Take or upload a product photo"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </label>
          <button className="btn" disabled={!imageDataUrl || identifying} onClick={() => void identify()}>
            {identifying ? "Identifying…" : "🔍 Identify product"}
          </button>
        </div>
        {imageDataUrl && (
          <div className="photo-preview">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={imgRef} src={imageDataUrl} alt="Uploaded product" crossOrigin="anonymous" />
          </div>
        )}
        {status && <p className="info-box" style={{ marginTop: "0.8rem" }}>{status}</p>}
        <p className="muted small">
          Honest limits: recognition works best for common packaged goods in good light
          with the label facing the camera. Brand-level accuracy needs a barcode scan or a
          configured vision API key (see README). Low-confidence results ask you to choose.
        </p>
      </section>

      {suggestions.length > 0 && (
        <section className="card">
          <h3>Identification suggestions</h3>
          {isLowConfidence(suggestions) && (
            <p className="error-box">⚠ Low confidence — please choose the correct suggestion or correct the category below.</p>
          )}
          <div className="suggestion-list">
            {suggestions.map((s, i) => (
              <label key={`${s.productName}-${i}`} className={selected === i ? "suggestion selected" : "suggestion"}>
                <input
                  type="radio"
                  name="identification"
                  checked={selected === i}
                  onChange={() => {
                    setSelected(i);
                    applySuggestion(s);
                  }}
                />
                <span>
                  <strong>{s.productName}</strong>
                  <small>
                    {s.categoryName} › {s.subcategoryName}
                    {s.brandName ? ` · Brand: ${s.brandName}` : ""} · {Math.round(s.confidence * 100)}% confidence
                    {" "}({s.source === "ocr" ? `packaging text: “${s.evidence}”` : s.source === "vision-api" ? "vision API" : `image model: “${s.evidence}”`})
                  </small>
                </span>
              </label>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <h3>Confirm and add to inventory</h3>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <Field label="Matches an existing product?">
            <select
              value={form.existingProductId}
              onChange={(e) => {
                const id = e.target.value;
                const match = products.find((p) => String(p.id) === id);
                setForm((f) => ({
                  ...f,
                  existingProductId: id,
                  ...(match
                    ? {
                        name: match.name,
                        categoryId: String(match.categoryId),
                        subcategoryName: match.subcategoryName ?? "",
                        brandName: match.brandName ?? "",
                        unit: match.unit,
                        packSize: String(match.packSize),
                      }
                    : {}),
                }));
              }}
            >
              <option value="">No — this is a new product</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.categoryName}{p.subcategoryName ? ` › ${p.subcategoryName}` : ""} (stock {p.stock})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Product name *">
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Identified product name" />
          </Field>
          <Field label="Category *">
            <select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              <option value="">Choose category…</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Subcategory (type a new one if needed)">
            <input
              list="photo-subcategories"
              value={form.subcategoryName}
              onChange={(e) => setForm({ ...form, subcategoryName: e.target.value })}
              placeholder="e.g. Cold Drinks"
            />
            <datalist id="photo-subcategories">
              {visibleSubcategories.map((s) => <option key={s.id} value={s.name} />)}
            </datalist>
          </Field>
          <Field label="Brand (if detected / known)">
            <input
              list="photo-brands"
              value={form.brandName}
              onChange={(e) => setForm({ ...form, brandName: e.target.value })}
              placeholder="e.g. Pepsi"
            />
            <datalist id="photo-brands">
              {brands.map((b) => <option key={b.id} value={b.name} />)}
            </datalist>
          </Field>
          <Field label="Unit">
            <input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
          </Field>
          {!existingProduct && (
            <>
              <Field label="Cost price (PKR)">
                <input type="number" min="0" step="any" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} />
              </Field>
              <Field label="Sale price (PKR)">
                <input type="number" min="0" step="any" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} />
              </Field>
              <Field label="Units per crate / pack">
                <input type="number" min="1" step="1" value={form.packSize} onChange={(e) => setForm({ ...form, packSize: e.target.value })} />
              </Field>
            </>
          )}
          <Field label="Quantity to add *">
            <div className="qty-inline">
              <button type="button" className="btn btn-small" aria-label="Decrease quantity" onClick={() => setForm((f) => ({ ...f, quantity: String(Math.max(0, (Number(f.quantity) || 0) - 1)) }))}>−</button>
              <input type="number" min="0" step="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
              <button type="button" className="btn btn-small" aria-label="Increase quantity" onClick={() => setForm((f) => ({ ...f, quantity: String((Number(f.quantity) || 0) + 1) }))}>+</button>
              <button type="button" className="btn btn-small" onClick={listenForQuantity} disabled={listening}>
                {listening ? "🎙 Listening…" : "🎙 Say quantity"}
              </button>
            </div>
          </Field>
          {existingProduct && (
            <p className="info-box span-2">
              Adding to existing product <strong>{existingProduct.name}</strong> — current stock{" "}
              {existingProduct.stock} {existingProduct.unit}, sale price {pkr(existingProduct.salePrice)}.
              New stock will be {existingProduct.stock + (Number(form.quantity) || 0)} {existingProduct.unit}.
            </p>
          )}
          <div className="form-actions span-2">
            <button type="submit" className="btn btn-primary">
              {existingProduct
                ? `✓ Confirm — add ${form.quantity || 0} to ${existingProduct.name}`
                : `✓ Confirm — create product in this category with ${form.quantity || 0} in stock`}
            </button>
          </div>
        </form>
        {done && <p className="info-box" style={{ marginTop: "0.8rem" }}>✅ {done}</p>}
      </section>
    </div>
  );
}

interface SpeechRecognitionLike {
  lang: string;
  onresult: ((event: { results: { [index: number]: { [index: number]: { transcript: string } } } }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
}
