/**
 * Shared scan helpers used by both the API and the web UI:
 * spoken-quantity parsing and crate/pack maths.
 */

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};

/**
 * Parse a quantity from spoken-style text.
 * Examples: "26" -> 26, "I have 26 of these" -> 26,
 * "twenty six" -> 26, "add forty-five please" -> 45, "a dozen" -> 12.
 * Returns null when no quantity can be found.
 */
export function parseSpokenQuantity(text: string): number | null {
  if (!text) return null;
  const cleaned = text.toLowerCase().replace(/,/g, "").trim();

  const digitMatch = cleaned.match(/\d+/);
  if (digitMatch) {
    const value = parseInt(digitMatch[0], 10);
    return Number.isFinite(value) ? value : null;
  }

  if (/\bdozen\b/.test(cleaned)) {
    const before = cleaned.split("dozen")[0].trim().split(/\s+/).pop() ?? "";
    const multiplier = NUMBER_WORDS[before];
    return (multiplier && multiplier > 0 ? multiplier : 1) * 12;
  }

  const words = cleaned.replace(/-/g, " ").split(/\s+/);
  let total: number | null = null;
  for (let i = 0; i < words.length; i++) {
    const value = NUMBER_WORDS[words[i]];
    if (value === undefined) continue;
    if (value === 100) {
      total = (total ?? 1) * 100;
      continue;
    }
    // Compound numbers: "twenty six" = 20 + 6, "one hundred five" = 105.
    total = (total ?? 0) + value;
  }
  return total;
}

/** Total units from whole crates/packs plus loose units. */
export function crateUnits(crates: number, packSize: number, looseUnits = 0): number {
  if (!Number.isInteger(crates) || crates < 0) throw new Error("Crates must be a whole number, zero or more");
  if (!Number.isInteger(packSize) || packSize <= 0) throw new Error("Pack size must be a positive whole number");
  if (!Number.isInteger(looseUnits) || looseUnits < 0) throw new Error("Loose units must be a whole number, zero or more");
  return crates * packSize + looseUnits;
}
