export const BRACELET_PROMO_CODE = "WATER10";
export const BRACELET_PROMO_ENABLED = false;
// Midnight starting December 1 in Vancouver (PST, UTC−08:00).
export const BRACELET_PROMO_END = Date.parse("2026-12-01T00:00:00-08:00");

export function braceletPromotionActive(now = Date.now()): boolean {
  return BRACELET_PROMO_ENABLED && now < BRACELET_PROMO_END;
}

export function normalizePromoCode(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 40) throw new Error("Enter a valid promo code.");
  const code = value.trim().toUpperCase();
  if (code && code !== BRACELET_PROMO_CODE && code !== "BOXING20") throw new Error("This promo code isn’t valid.");
  return code;
}

// Round each bracelet once, then multiply by quantity in both UI and checkout.
export function promotionalUnitPrice(priceCents: number): number {
  return Math.round(priceCents * 9 / 10);
}
