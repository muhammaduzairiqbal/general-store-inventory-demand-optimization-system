export interface Product {
  id: number;
  sku: string;
  barcode: string;
  name: string;
  categoryId: number;
  categoryName: string;
  subcategoryId: number | null;
  subcategoryName: string | null;
  brandId: number | null;
  brandName: string | null;
  packSize: number;
  crateBarcode: string;
  supplierId: number | null;
  supplierName: string | null;
  costPrice: number;
  salePrice: number;
  marginPercent: number;
  stock: number;
  reorderLevel: number;
  unit: string;
  expiryDate: string | null;
  stockValue: number;
  status: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
}

export interface Category {
  id: number;
  name: string;
  description: string;
  product_count: number;
}

export interface Subcategory {
  id: number;
  categoryId: number;
  categoryName?: string;
  name: string;
  productCount?: number;
}

export interface Brand {
  id: number;
  name: string;
  productCount?: number;
}

export interface Supplier {
  id: number;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  leadTimeDays: number;
  productCount: number;
}

export interface SaleSummary {
  id: number;
  invoiceNo: string;
  customerName: string;
  subtotal: number;
  discount: number;
  total: number;
  createdAt: string;
  itemLines: number;
  units: number;
}

export interface SaleDetail extends Omit<SaleSummary, "itemLines" | "units"> {
  items: {
    productId: number;
    productName: string;
    sku: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
}

export interface PurchaseOrder {
  id: number;
  poNo: string;
  supplierId: number;
  supplierName: string;
  status: "DRAFT" | "ORDERED" | "RECEIVED" | "CANCELLED";
  total: number;
  createdAt: string;
  receivedAt: string | null;
  items: {
    productId: number;
    productName: string;
    sku: string;
    unit: string;
    quantity: number;
    unitCost: number;
    lineTotal: number;
  }[];
}

export interface DemandItem {
  product: Product;
  averageDailyDemand: number;
  demandStdDev: number;
  forecastDailyDemand: number;
  safetyStock: number;
  reorderPoint: number;
  economicOrderQuantity: number;
  suggestedOrderQuantity: number;
  daysOfStockLeft: number | null;
  risk: "OUT_OF_STOCK" | "SHORTAGE_RISK" | "HEALTHY" | "OVERSTOCK";
}

export interface Movement {
  id: number;
  productId: number;
  productName: string;
  sku: string;
  type: string;
  quantityChange: number;
  stockAfter: number;
  reason: string;
  reference: string;
  createdAt: string;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* keep default message */
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(url: string) => request<T>(url),
  post: <T>(url: string, body?: unknown) =>
    request<T>(url, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(url: string, body: unknown) =>
    request<T>(url, { method: "PUT", body: JSON.stringify(body) }),
  delete: (url: string) => request<void>(url, { method: "DELETE" }),
};

export const pkr = (n: number) =>
  "Rs " + Math.round(n).toLocaleString("en-PK");

export const formatDate = (iso: string) => {
  const d = new Date(iso.replace(" ", "T") + (iso.includes("T") || iso.length <= 10 ? "" : "Z"));
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
