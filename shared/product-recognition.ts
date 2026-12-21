/**
 * Mapping layer for AI product-photo identification.
 *
 * The on-device model (MobileNet, ImageNet labels) and OCR of packaging text
 * produce raw labels/words; this module turns them into general-store
 * category / subcategory / brand suggestions. It is pure and unit-tested.
 * Identification is a suggestion only — the user always confirms or corrects
 * before anything is registered in inventory.
 */

export interface IdentificationSuggestion {
  /** What the app thinks the product is, e.g. "Cold drink bottle". */
  productName: string;
  categoryName: string;
  subcategoryName: string;
  brandName: string | null;
  /** 0–1 confidence for this suggestion. */
  confidence: number;
  /** Where the signal came from. */
  source: "image-model" | "ocr" | "vision-api";
  /** Raw label/text that produced this suggestion. */
  evidence: string;
}

export interface ModelPrediction {
  className: string;
  probability: number;
}

interface Rule {
  keywords: string[];
  productName: string;
  categoryName: string;
  subcategoryName: string;
  brandName?: string;
}

/** ImageNet-label rules, most specific first. */
const LABEL_RULES: Rule[] = [
  { keywords: ["water bottle"], productName: "Water bottle", categoryName: "Beverages", subcategoryName: "Water" },
  { keywords: ["pop bottle", "soda bottle"], productName: "Cold drink bottle", categoryName: "Beverages", subcategoryName: "Cold Drinks" },
  { keywords: ["beer bottle", "wine bottle", "bottle"], productName: "Bottled drink", categoryName: "Beverages", subcategoryName: "Cold Drinks" },
  { keywords: ["milk can", "milk"], productName: "Milk", categoryName: "Dairy & Bakery", subcategoryName: "Milk & Yogurt" },
  { keywords: ["soap dispenser", "soap"], productName: "Soap", categoryName: "Household & Cleaning", subcategoryName: "Soap & Dishwash" },
  { keywords: ["packet", "envelope"], productName: "Packet (spices / masala or snack packet)", categoryName: "Groceries & Staples", subcategoryName: "Spices" },
  { keywords: ["carton"], productName: "Carton pack (juice / milk)", categoryName: "Beverages", subcategoryName: "Cold Drinks" },
  { keywords: ["coffee mug", "cup", "teapot"], productName: "Tea / coffee item", categoryName: "Beverages", subcategoryName: "Tea & Coffee" },
  { keywords: ["banana", "apple", "orange", "lemon", "mango", "pomegranate"], productName: "Fresh fruit", categoryName: "Groceries & Staples", subcategoryName: "Fresh Produce" },
  { keywords: ["bread", "bagel", "pretzel"], productName: "Bread / bakery item", categoryName: "Dairy & Bakery", subcategoryName: "Bakery" },
  { keywords: ["egg"], productName: "Eggs", categoryName: "Dairy & Bakery", subcategoryName: "Eggs" },
  { keywords: ["chocolate", "candy", "lollipop"], productName: "Sweets / chocolate", categoryName: "Snacks & Confectionery", subcategoryName: "Sweets" },
  { keywords: ["biscuit", "cookie", "cracker"], productName: "Biscuits", categoryName: "Snacks & Confectionery", subcategoryName: "Biscuits" },
  { keywords: ["detergent", "bleach", "cleaner"], productName: "Cleaning product", categoryName: "Household & Cleaning", subcategoryName: "Cleaning" },
  { keywords: ["shampoo", "lotion", "perfume"], productName: "Personal care item", categoryName: "Personal Care", subcategoryName: "Hair Care" },
  { keywords: ["toothbrush", "toothpaste"], productName: "Toothpaste / oral care", categoryName: "Personal Care", subcategoryName: "Oral Care" },
  { keywords: ["sugar", "flour", "rice"], productName: "Grocery staple", categoryName: "Groceries & Staples", subcategoryName: "Sugar & Essentials" },
  { keywords: ["can", "tin"], productName: "Canned / tinned item", categoryName: "Groceries & Staples", subcategoryName: "Sugar & Essentials" },
  { keywords: ["box", "package", "bag"], productName: "Packaged grocery item", categoryName: "Groceries & Staples", subcategoryName: "Sugar & Essentials" },
];

/** Brand / product words OCR can read off packaging. */
const OCR_RULES: (Rule & { words: string[] })[] = [
  { words: ["pepsi"], keywords: [], productName: "Pepsi cold drink", categoryName: "Beverages", subcategoryName: "Cold Drinks", brandName: "Pepsi" },
  { words: ["coca-cola", "coca cola", "coke"], keywords: [], productName: "Coca-Cola cold drink", categoryName: "Beverages", subcategoryName: "Cold Drinks", brandName: "Coca-Cola" },
  { words: ["nestle pure life", "pure life"], keywords: [], productName: "Nestlé Pure Life water", categoryName: "Beverages", subcategoryName: "Water", brandName: "Nestlé" },
  { words: ["masala", "chilli", "chili", "turmeric", "haldi", "garam", "spice", "shan", "national foods"], keywords: [], productName: "Masala / spice packet", categoryName: "Groceries & Staples", subcategoryName: "Spices" },
  { words: ["tapal", "danedar", "chai", "tea"], keywords: [], productName: "Tea pack", categoryName: "Beverages", subcategoryName: "Tea & Coffee", brandName: "Tapal" },
  { words: ["nescafe", "coffee"], keywords: [], productName: "Coffee jar", categoryName: "Beverages", subcategoryName: "Tea & Coffee", brandName: "Nescafé" },
  { words: ["lay's", "lays", "kurkure", "chips"], keywords: [], productName: "Chips packet", categoryName: "Snacks & Confectionery", subcategoryName: "Chips" },
  { words: ["sooper", "biscuit", "peek freans"], keywords: [], productName: "Biscuits pack", categoryName: "Snacks & Confectionery", subcategoryName: "Biscuits", brandName: "Peek Freans" },
  { words: ["surf excel", "detergent", "washing powder"], keywords: [], productName: "Washing powder", categoryName: "Household & Cleaning", subcategoryName: "Laundry", brandName: "Unilever" },
  { words: ["lifebuoy", "soap", "sabon"], keywords: [], productName: "Soap bar", categoryName: "Household & Cleaning", subcategoryName: "Soap & Dishwash", brandName: "Lifebuoy" },
  { words: ["harpic", "toilet cleaner", "vim", "dishwash"], keywords: [], productName: "Cleaning / dishwash product", categoryName: "Household & Cleaning", subcategoryName: "Cleaning" },
  { words: ["colgate", "toothpaste"], keywords: [], productName: "Toothpaste", categoryName: "Personal Care", subcategoryName: "Oral Care", brandName: "Colgate" },
  { words: ["sunsilk", "shampoo"], keywords: [], productName: "Shampoo bottle", categoryName: "Personal Care", subcategoryName: "Hair Care", brandName: "Sunsilk" },
  { words: ["dettol", "antiseptic"], keywords: [], productName: "Dettol antiseptic", categoryName: "Personal Care", subcategoryName: "Antiseptic", brandName: "Dettol" },
  { words: ["rooh afza", "hamdard"], keywords: [], productName: "Rooh Afza syrup", categoryName: "Beverages", subcategoryName: "Syrups", brandName: "Hamdard" },
  { words: ["dalda", "cooking oil", "ghee", "sufi"], keywords: [], productName: "Cooking oil / ghee", categoryName: "Groceries & Staples", subcategoryName: "Cooking Oil & Ghee" },
  { words: ["atta", "flour", "rice", "basmati", "sugar", "cheeni"], keywords: [], productName: "Grocery staple (atta / rice / sugar)", categoryName: "Groceries & Staples", subcategoryName: "Flour & Rice" },
  { words: ["milk", "doodh", "dahi", "yogurt", "yoghurt"], keywords: [], productName: "Milk / yogurt", categoryName: "Dairy & Bakery", subcategoryName: "Milk & Yogurt" },
  { words: ["candyland", "eclair", "candy", "toffee"], keywords: [], productName: "Sweets / candy", categoryName: "Snacks & Confectionery", subcategoryName: "Sweets", brandName: "Candyland" },
];

export const LOW_CONFIDENCE_THRESHOLD = 0.25;

export function isLowConfidence(suggestions: IdentificationSuggestion[]): boolean {
  return suggestions.length === 0 || suggestions[0].confidence < LOW_CONFIDENCE_THRESHOLD;
}

/** Map MobileNet predictions to store suggestions, best first, de-duplicated. */
export function mapModelPredictions(predictions: ModelPrediction[]): IdentificationSuggestion[] {
  const suggestions: IdentificationSuggestion[] = [];
  for (const prediction of predictions) {
    const label = prediction.className.toLowerCase();
    const rule = LABEL_RULES.find((r) => r.keywords.some((k) => label.includes(k)));
    if (!rule) continue;
    if (suggestions.some((s) => s.productName === rule.productName)) continue;
    suggestions.push({
      productName: rule.productName,
      categoryName: rule.categoryName,
      subcategoryName: rule.subcategoryName,
      brandName: rule.brandName ?? null,
      confidence: Math.round(prediction.probability * 1000) / 1000,
      source: "image-model",
      evidence: prediction.className,
    });
  }
  return suggestions.sort((a, b) => b.confidence - a.confidence);
}

/** Map OCR packaging text to store suggestions. OCR hits are strong signals. */
export function mapOcrText(text: string): IdentificationSuggestion[] {
  const cleaned = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  const suggestions: IdentificationSuggestion[] = [];
  for (const rule of OCR_RULES) {
    const hit = rule.words.find((w) => cleaned.includes(w));
    if (!hit) continue;
    if (suggestions.some((s) => s.productName === rule.productName)) continue;
    suggestions.push({
      productName: rule.productName,
      categoryName: rule.categoryName,
      subcategoryName: rule.subcategoryName,
      brandName: rule.brandName ?? null,
      // A readable brand/product word on the packet is a strong signal,
      // but OCR can misread, so never claim certainty.
      confidence: rule.brandName ? 0.85 : 0.7,
      source: "ocr",
      evidence: hit,
    });
  }
  return suggestions.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Merge model + OCR suggestions. When both agree on a category/subcategory,
 * confidence is boosted; the merged list is sorted best-first.
 */
export function mergeSuggestions(
  model: IdentificationSuggestion[],
  ocr: IdentificationSuggestion[],
): IdentificationSuggestion[] {
  const merged = [...ocr, ...model];
  for (const suggestion of merged) {
    const agrees = merged.some(
      (other) =>
        other !== suggestion &&
        other.source !== suggestion.source &&
        other.categoryName === suggestion.categoryName &&
        other.subcategoryName === suggestion.subcategoryName,
    );
    if (agrees) suggestion.confidence = Math.min(0.97, suggestion.confidence + 0.1);
    // Carry a brand detected by OCR onto a matching model suggestion.
    if (!suggestion.brandName) {
      const brandSource = merged.find(
        (other) =>
          other.brandName &&
          other.categoryName === suggestion.categoryName &&
          other.subcategoryName === suggestion.subcategoryName,
      );
      if (brandSource) suggestion.brandName = brandSource.brandName;
    }
  }
  const seen = new Set<string>();
  return merged
    .sort((a, b) => b.confidence - a.confidence)
    .filter((s) => {
      const key = `${s.productName}|${s.categoryName}|${s.subcategoryName}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Validate an uploaded product image (data URL) before storing it. */
export function validateImageDataUrl(
  dataUrl: string,
  maxBytes = 2 * 1024 * 1024,
): { ok: true; mime: string; bytes: number } | { ok: false; error: string } {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? "");
  if (!match) {
    return { ok: false, error: "Image must be a JPEG, PNG or WebP photo." };
  }
  const bytes = Math.floor((match[2].length * 3) / 4);
  if (bytes > maxBytes) {
    return { ok: false, error: `Image is too large (${Math.round(bytes / 1024)} KB). Maximum is ${Math.round(maxBytes / 1024)} KB.` };
  }
  if (bytes < 100) return { ok: false, error: "Image file looks empty or corrupted." };
  return { ok: true, mime: match[1], bytes };
}
