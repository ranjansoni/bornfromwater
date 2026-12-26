export const BOXING_DAY_CODE = 'BOXING20';
export const BOXING_DAY_START = Date.parse('2026-12-26T00:00:00-08:00');
// Exclusive end: midnight starting December 28 in Vancouver (PST).
export const BOXING_DAY_END = Date.parse('2026-12-28T00:00:00-08:00');

export function boxingDaySaleActive(now = Date.now()) {
  return now >= BOXING_DAY_START && now < BOXING_DAY_END;
}

export function boxingDayUnitPrice(priceCents: number) {
  return Math.round(priceCents * 80 / 100);
}
