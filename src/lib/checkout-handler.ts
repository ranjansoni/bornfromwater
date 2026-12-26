import "server-only";
import { createPendingOrder, getOrderByCheckoutRequest } from "@/lib/order-store";
import { isUuid, signingSecret, validateCart } from "@/lib/orders";
import { CheckoutExpiredError, checkoutDestination, retireCheckout, statusPath } from "@/lib/stripe-checkout";
import { stripeConfiguration } from "@/lib/stripe-config";
import { catalog } from './catalog-store';
import { trackCartCheckout } from '@/lib/cart-activity-handler';
import { purchaseEligibility } from './purchase-location';
import { braceletPromotionActive, normalizePromoCode, promotionalUnitPrice } from './bracelet-promotion';
import { boxingDaySaleActive, boxingDayUnitPrice, BOXING_DAY_CODE } from './boxing-day-sale';

const defaults = { boxingDaySaleActive, braceletPromotionActive, purchaseEligibility, getCatalog: catalog.list, createPendingOrder, getOrderByCheckoutRequest, checkoutDestination, retireCheckout, stripeConfiguration, signingSecret, trackCartCheckout };
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function handleCheckout(request: Request, deps: Omit<typeof defaults, 'boxingDaySaleActive'> & { boxingDaySaleActive?: typeof boxingDaySaleActive } = defaults) {
  const eligibility = deps.purchaseEligibility(request.headers);
  if (!eligibility.allowed) return json({ error: eligibility.message, code: 'CANADA_ONLY' }, 403);
  let body;
  try {
    body = await request.json();
    if (!body || !isUuid(body.checkoutId)) throw new Error();
    if (body.action !== undefined && body.action !== "retire") throw new Error();
  } catch {
    return json({ error: "Invalid checkout request." }, 400);
  }
  let promoCode: string;
  try { promoCode = normalizePromoCode(body.promoCode); }
  catch (error) { return json({ error: (error as Error).message, code: "INVALID_PROMO_CODE" }, 400); }
  const boxingSale = deps.boxingDaySaleActive?.() ?? false;
  // Automatic and authoritative: no client code or claimed discount can stack it.
  if (boxingSale && body.action !== 'retire') promoCode = BOXING_DAY_CODE;
  try {
    // Keep the original attempt even after a catalogue update or a lost response.
    // Its unguessable UUID is the retry identity; it cannot mutate the saved cart.
    let order = await deps.getOrderByCheckoutRequest(body.checkoutId);
    if (order?.paymentProvider === "godaddy") return json({ paymentPath: statusPath(order) });
    if (order && body.action !== "retire" && (order.validatedCart[0]?.promoCode ?? "") !== promoCode) {
      return json({ error: "Your promo code changed. Return to checkout and try again.", code: "PROMO_CHANGED" }, 409);
    }
    const config = deps.stripeConfiguration();
    deps.signingSecret();
    const previousShipping = order?.stripeCheckoutParams?.shipping_options?.[0]
      ?.shipping_rate_data?.fixed_amount?.amount;
    if (order?.paymentProvider === "stripe" && previousShipping !== undefined &&
        previousShipping !== config.shippingCents && body.action !== "retire") {
      // A saved Stripe Session cannot be repriced. Close it before the customer
      // starts a new checkout with the current shipping offer.
      return json({ paymentPath: await deps.retireCheckout(order) });
    }
    if (!order) {
      if (promoCode && body.action !== "retire" && !(promoCode === BOXING_DAY_CODE ? boxingSale : deps.braceletPromotionActive())) {
        return json({ error: "This offer has ended. Please review your cart and continue at the current price.", code: "PROMO_EXPIRED" }, 400);
      }
      let cart;
      const products = await deps.getCatalog();
      try { cart = validateCart(body.items, products); }
      catch { return json({ error: "Please check your cart. An item or quantity is unavailable.", code: "CATALOG_CHANGED" }, 400); }
      if (body.expectedPrices && cart.lines.some(({ product }) => body.expectedPrices[product.slug] !== product.priceCents)) {
        return json({ error: "A price changed. Please review your updated cart before continuing.", code: "CATALOG_CHANGED" }, 409);
      }
      const lines = promoCode ? cart.lines.map(line => {
        const priceCents = promoCode === BOXING_DAY_CODE ? boxingDayUnitPrice(line.product.priceCents) : promotionalUnitPrice(line.product.priceCents);
        return { ...line, product: { ...line.product, priceCents },
          lineTotalCents: priceCents * line.quantity, promoCode,
          originalUnitPriceCents: line.product.priceCents };
      }) : cart.lines;
      order = await deps.createPendingOrder(lines, lines.reduce((sum, line) => sum + line.lineTotalCents, 0), body.checkoutId, config.livemode, config.accountId);
    }
    // A concurrent legacy request can win the unique checkout_request_id insert.
    if (order.paymentProvider === "godaddy") return json({ paymentPath: statusPath(order) });
    if (body.action !== "retire" && (order.validatedCart[0]?.promoCode ?? "") !== promoCode) {
      return json({ error: "Your promo code changed. Return to checkout and try again.", code: "PROMO_CHANGED" }, 409);
    }
    // Even if the original POST has not inserted yet, reserve its UUID through
    // the same unique insert and retire that Session. A late retry cannot reopen it.
    if (body.action === "retire") return json({ paymentPath: await deps.retireCheckout(order) });
    const paymentPath = await deps.checkoutDestination(order);
    // Cart reporting is best-effort; it cannot change the order or prevent payment.
    try { if (deps.trackCartCheckout) await deps.trackCartCheckout(request, body.cartTracking, order); }
    catch { /* The checkout remains valid if observation storage is unavailable. */ }
    return json({ paymentPath });
  } catch (error) {
    if (error instanceof CheckoutExpiredError) {
      return json({ error: "This checkout has ended. You can start a new checkout.", code: "CHECKOUT_ENDED", checkoutId: body.checkoutId }, 409);
    }
    console.error("Checkout creation unavailable", { checkoutId: body.checkoutId });
    return json({ error: "We couldn’t open checkout. Please retry this checkout. If you already submitted payment, contact us before paying again." }, 503);
  }
}
