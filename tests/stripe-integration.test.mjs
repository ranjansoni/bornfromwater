import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createOrderStore } from '../src/lib/order-store.ts';
import { checkoutDestination, retireCheckout, CheckoutExpiredError } from '../src/lib/stripe-checkout.ts';
import { recoverChangedCheckout } from '../src/lib/checkout-recovery.ts';
import { cartKey, CHECKOUT_ATTEMPT_KEY, readAttempt } from '../src/lib/checkout-attempt.ts';
import { handleCheckout } from '../src/lib/checkout-handler.ts';
import { handleStripeWebhook } from '../src/lib/stripe-webhook.ts';
import { validateCart, verifyOrderToken } from '../src/lib/orders.ts';
import { shippingConfiguration } from '../src/lib/shipping-config.ts';
import { braceletPromotionActive, BRACELET_PROMO_END, normalizePromoCode, promotionalUnitPrice } from '../src/lib/bracelet-promotion.ts';
import { products } from '../src/lib/catalog-seed.ts';
import { checkoutId, accountId, config, sdk, secret, session, webhookRequest, vercelPurchaseEligibility } from './fixtures.mjs';
import { boxingDaySaleActive, boxingDayUnitPrice, BOXING_DAY_CODE, BOXING_DAY_START, BOXING_DAY_END } from '../src/lib/boxing-day-sale.ts';
import { POST as retiredCharge } from '../src/app/api/checkout/charge/route.ts';

process.env.ORDER_SIGNING_SECRET = 'test-only-signing-secret-at-least-32-characters';
const db = new PGlite();
await db.exec(await readFile(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
const store = createOrderStore({ query: async (sql, params) => (await db.query(sql, params)).rows });
const product = products.find(p => p.slug === 'new-beginnings');
const items = [{ slug: product.slug, quantity: 1 }];
const cart = validateCart(items, products);
beforeEach(() => db.exec('TRUNCATE orders CASCADE'));
after(() => db.close());

function harness(checkoutConfig = config) {
  const sessions = new Map(); const requests = []; let current;
  const stripe = { webhooks: sdk.webhooks, accounts: { retrieveCurrent: async () => ({ id: accountId }) },
    checkout: { sessions: {
      create: async (params, options) => {
        requests.push(structuredClone({ params, options }));
        if (!sessions.has(options.idempotencyKey)) {
          const total = params.line_items.reduce((sum, line) => sum + line.quantity * line.price_data.unit_amount, 0);
          current = session({ id: `cs_test_${params.client_reference_id}`, client_reference_id: params.client_reference_id, metadata: params.metadata,
            amount_subtotal: total, amount_total: total + checkoutConfig.shippingCents,
            total_details: { amount_shipping: checkoutConfig.shippingCents, amount_tax: 0, amount_discount: 0 },
            status: 'open', payment_status: 'unpaid' });
          sessions.set(options.idempotencyKey, current);
        }
        return sessions.get(options.idempotencyKey);
      },
      retrieve: async id => {
        if (current?.id === id) return current;
        return [...sessions.values()].find(value => value.id === id);
      },
      expire: async id => {
        assert.equal(current.id, id);
        assert.equal(current.status, 'open');
        current = { ...current, status: 'expired', url: null };
        sessions.set(`bfw-checkout-${current.client_reference_id}`, current);
        return current;
      },
    } } };
  const deps = { ...store, stripeClient: () => stripe, stripeConfiguration: () => checkoutConfig, webhookSecret: () => secret };
  const checkoutDeps = { ...deps, braceletPromotionActive: () => true, purchaseEligibility: vercelPurchaseEligibility, getCatalog: async () => products, signingSecret: () => process.env.ORDER_SIGNING_SECRET,
    checkoutDestination: order => checkoutDestination(order, deps), retireCheckout: order => retireCheckout(order, deps) };
  return { deps, checkoutDeps, stripe, requests, get current() { return current; }, set current(v) { current = v; } };
}
const request = (body = { items, checkoutId }, country = 'CA') => new Request('http://localhost/api/checkout', { method: 'POST', headers: { 'x-vercel-ip-country': country }, body: JSON.stringify(body) });
async function pending() { return store.createPendingOrder(cart.lines, cart.totalCents, checkoutId, false, accountId); }
async function started(h) {
  const initial = await pending(); await checkoutDestination(initial, h.deps); return store.getOrder(initial.orderId);
}

test('WATER10 validates the code and rounds each bracelet consistently', () => {
  assert.equal(braceletPromotionActive(BRACELET_PROMO_END - 1), false);
  assert.equal(braceletPromotionActive(BRACELET_PROMO_END), false);
  assert.equal(normalizePromoCode(' water10 '), 'WATER10');
  assert.equal(normalizePromoCode(undefined), '');
  for (const invalid of ['FAKE', 10, {}, 'x'.repeat(41)]) assert.throws(() => normalizePromoCode(invalid));
  assert.equal(promotionalUnitPrice(4900), 4410);
  assert.equal(promotionalUnitPrice(1005), 905);
});

test('WATER10 persists discounted prices, leaves shipping unchanged and approves the exact paid total', async () => {
  const h = harness();
  const body = { items: [{ slug: product.slug, quantity: 2 }], checkoutId, promoCode: ' water10 ',
    expectedPrices: { [product.slug]: product.priceCents }, discountCents: 999999 };
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  const saved = await store.getOrderByCheckoutRequest(checkoutId);
  const expectedUnit = promotionalUnitPrice(product.priceCents);
  assert.equal(saved.totalCents, expectedUnit * 2);
  assert.equal(saved.validatedCart[0].unitPriceCents, expectedUnit);
  assert.equal(saved.validatedCart[0].originalUnitPriceCents, product.priceCents);
  assert.equal(saved.validatedCart[0].promoCode, 'WATER10');
  assert.equal(h.requests[0].params.line_items[0].price_data.unit_amount, expectedUnit);
  assert.match(h.requests[0].params.line_items[0].price_data.product_data.description, /WATER10: 10% off applied/);
  assert.equal(h.current.amount_total, expectedUnit * 2 + config.shippingCents);
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  assert.equal((await handleCheckout(request({ ...body, promoCode: '' }), h.checkoutDeps)).status, 409);
  h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  assert.equal((await store.getOrder(saved.orderId)).paymentStatus, 'approved');
});

test('invalid promo codes cannot create orders or Stripe Sessions', async () => {
  const h = harness();
  for (const promoCode of ['FAKE', 10, { code: 'WATER10' }]) {
    const response = await handleCheckout(request({ items, checkoutId, promoCode }), h.checkoutDeps);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INVALID_PROMO_CODE');
  }
  assert.equal((await db.query('SELECT * FROM orders')).rows.length, 0);
  assert.equal(h.requests.length, 0);
});

test('disabled WATER10 rejects new redemptions and ordinary checkout charges regular prices', async () => {
  const h = harness();
  h.checkoutDeps.braceletPromotionActive = braceletPromotionActive;
  const rejected = await handleCheckout(request({ items, checkoutId, promoCode: 'WATER10' }), h.checkoutDeps);
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).code, 'PROMO_EXPIRED');
  assert.equal(h.requests.length, 0);
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 200);
  assert.equal(h.requests[0].params.line_items[0].price_data.unit_amount, product.priceCents);
});

test('after the cutoff WATER10 cannot start a new order, while saved checkouts remain frozen', async () => {
  const h = harness();
  const promoBody = { items, checkoutId, promoCode: 'WATER10' };
  h.checkoutDeps.braceletPromotionActive = () => false;
  const expired = await handleCheckout(request(promoBody), h.checkoutDeps);
  assert.equal(expired.status, 400);
  assert.equal((await expired.json()).code, 'PROMO_EXPIRED');
  assert.equal((await db.query('SELECT * FROM orders')).rows.length, 0);
  h.checkoutDeps.braceletPromotionActive = () => true;
  assert.equal((await handleCheckout(request(promoBody), h.checkoutDeps)).status, 200);
  const frozen = h.current.amount_total;
  h.checkoutDeps.braceletPromotionActive = () => false;
  assert.equal((await handleCheckout(request(promoBody), h.checkoutDeps)).status, 200);
  assert.equal(h.current.amount_total, frozen);
});

test('adding WATER10 retires a previously full-price checkout before a new payment attempt', async () => {
  const h = harness();
  const previous = await started(h);
  const storage = savedAttempt();
  const send = (_url, init) => handleCheckout(new Request('http://localhost/api/checkout', {
    ...init, headers: { ...init.headers, 'x-vercel-ip-country': 'CA' },
  }), h.checkoutDeps);
  assert.equal(await recoverChangedCheckout(storage, items, send, 'WATER10'), null);
  assert.equal(readAttempt(storage), null);
  assert.equal((await store.getOrder(previous.orderId)).paymentStatus, 'expired');
});

test('removing WATER10 retires the saved discounted attempt and starts regular-price checkout', async () => {
  const h = harness();
  assert.equal((await handleCheckout(request({ items, checkoutId, promoCode: 'WATER10' }), h.checkoutDeps)).status, 200);
  const discounted = await store.getOrderByCheckoutRequest(checkoutId);
  const data = new Map([[CHECKOUT_ATTEMPT_KEY, JSON.stringify({ checkoutId, cartKey: cartKey(items), promoCode: 'WATER10' })]]);
  const storage = { getItem: key => data.get(key) ?? null, removeItem: key => data.delete(key) };
  const send = (_url, init) => handleCheckout(new Request('http://localhost/api/checkout', {
    ...init, headers: { ...init.headers, 'x-vercel-ip-country': 'CA' },
  }), h.checkoutDeps);
  h.checkoutDeps.braceletPromotionActive = braceletPromotionActive;
  assert.equal(await recoverChangedCheckout(storage, items, send), null);
  assert.equal(readAttempt(storage), null);
  assert.equal((await store.getOrder(discounted.orderId)).paymentStatus, 'expired');
  const freshId = '33333333-3333-4333-8333-333333333333';
  assert.equal((await handleCheckout(request({ items, checkoutId: freshId }), h.checkoutDeps)).status, 200);
  assert.equal(h.requests.at(-1).params.line_items[0].price_data.unit_amount, product.priceCents);
});

test('concurrent requests create one order and reuse frozen Session parameters', async () => {
  const h = harness();
  const responses = await Promise.all(Array.from({ length: 8 }, () => handleCheckout(request(), h.checkoutDeps)));
  assert.ok(responses.every(r => r.status === 200));
  assert.equal((await db.query('SELECT * FROM orders')).rows.length, 1);
  assert.ok(h.requests.length >= 1);
  for (const call of h.requests) assert.deepEqual(call, h.requests[0]);
  assert.equal(h.requests[0].params.line_items[0].price_data.unit_amount, product.priceCents);
  assert.equal(h.requests[0].params.adaptive_pricing.enabled, false);
  assert.equal(h.requests[0].params.ui_mode, 'hosted_page');
  assert.match(h.requests[0].params.integration_identifier, /^bornfromwater_hosted_[a-z]{8}$/);
  assert.equal(h.requests[0].params.billing_address_collection, 'required');
  const persisted = await store.getOrderByCheckoutRequest(checkoutId);
  assert.equal(persisted.stripeSessionId, h.current.id);
  assert.equal(persisted.stripeAccountId, accountId);
});

for (const [slug, name, cents] of [['ocean-whisper', 'Ocean Whisper', 4500], ['tide-bloom', 'Tide Bloom', 4900], ['rosewater-pearl', 'Rosewater Pearl', 4500]]) {
test(`${name} checkout preserves its price and 6.5 inches through signed payment confirmation`, async () => {
  const h = harness({ ...config, shippingCents: 0 });
  const ocean = products.find(p => p.slug === slug);
  const body = { checkoutId, items: [{ slug: ocean.slug, size: 'small', quantity: 1, priceCents: 1 }],
    expectedPrices: { [ocean.slug]: cents } };
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  const params = h.requests[0].params;
  assert.equal(params.line_items[0].price_data.unit_amount, cents);
  assert.equal(params.line_items[0].price_data.currency, 'cad');
  assert.equal(params.line_items[0].price_data.product_data.description, 'Bracelet size: 6.5″');
  assert.equal(h.current.amount_total, cents);
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  assert.equal((await db.query('SELECT * FROM orders')).rows.length, 1);
  h.current = { ...h.current, status: 'complete', payment_status: 'unpaid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  assert.equal((await store.getOrderByCheckoutRequest(checkoutId)).paymentStatus, 'processing');
  h.current = { ...h.current, payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.async_payment_succeeded', h.current), h.deps)).status, 200);
  const paid = await store.getOrderByCheckoutRequest(checkoutId);
  assert.equal(paid.paymentStatus, 'approved');
  assert.equal(paid.paidTotalCents, cents);
  assert.equal(paid.validatedCart[0].size, 'small');
});

test(`${name} quantities and mixed carts use server prices and reject unsupported sizes`, async () => {
  const h = harness({ ...config, shippingCents: 0 });
  for (const size of ['medium', 'large']) {
    assert.equal((await handleCheckout(request({ checkoutId, items: [{ slug, size, quantity: 1 }] }), h.checkoutDeps)).status, 400);
  }
  assert.equal(h.requests.length, 0);
  const body = { checkoutId, items: [{ slug, size: 'small', quantity: 2 },
    { slug: 'peridot-tide', size: 'medium', quantity: 1 }] };
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  assert.equal(h.current.amount_total, cents * 2 + 4900);
  assert.deepEqual(h.requests[0].params.line_items.map(line => [line.quantity, line.price_data.unit_amount]), [[2, cents], [1, 4900]]);
});
}
for (const [size, label] of [['small', '6.5″'], ['medium', '7″'], ['large', '7.5″']]) {
  test(`Midnight Tide size ${label} preserves CA$52, Canadian delivery and signed payment confirmation`, async () => {
    const h = harness({ ...config, ...shippingConfiguration({ STRIPE_SHIPPING_COUNTRIES: 'CA', FREE_SHIPPING_OFFER_ENABLED: 'true' }) });
    const body = { checkoutId, items: [{ slug: 'midnight-tide', size, quantity: 1, priceCents: 1 }], expectedPrices: { 'midnight-tide': 5200 } };
    for (const country of ['US', 'GB', 'IN', '']) {
      assert.equal((await handleCheckout(request(body, country), h.checkoutDeps)).status, 403);
    }
    assert.equal(h.requests.length, 0);
    assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
    const params = h.requests[0].params;
    assert.equal(params.mode, 'payment');
    assert.equal(params.ui_mode, 'hosted_page');
    assert.equal(params.line_items[0].price_data.unit_amount, 5200);
    assert.equal(params.line_items[0].price_data.currency, 'cad');
    assert.equal(params.line_items[0].price_data.product_data.description, 'Bracelet size: ' + label);
    assert.deepEqual(params.shipping_address_collection.allowed_countries, ['CA']);
    assert.equal(params.shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
    assert.equal(h.current.amount_total, 5200);
    assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
    assert.equal(h.requests.length, 1);
    h.current = { ...h.current, status: 'complete', payment_status: 'unpaid' };
    assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
    assert.equal((await store.getOrderByCheckoutRequest(checkoutId)).paymentStatus, 'processing');
    h.current = { ...h.current, payment_status: 'paid' };
    assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.async_payment_succeeded', h.current), h.deps)).status, 200);
    const paid = await store.getOrderByCheckoutRequest(checkoutId);
    assert.equal(paid.paymentStatus, 'approved');
    assert.equal(paid.paidTotalCents, 5200);
    assert.equal(paid.validatedCart[0].size, size);
  });
}
test('Midnight Tide mixed quantities preserve sizes, server prices and reject invalid sizing', async () => {
  const h = harness({ ...config, shippingCents: 0 });
  assert.equal((await handleCheckout(request({ checkoutId, items: [{ slug: 'midnight-tide', size: 'invalid', quantity: 1 }] }), h.checkoutDeps)).status, 400);
  assert.equal(h.requests.length, 0);
  const body = { checkoutId, items: [{ slug: 'midnight-tide', size: 'small', quantity: 2 }, { slug: 'midnight-tide', size: 'large', quantity: 1 }, { slug: 'rosewater-pearl', size: 'small', quantity: 1 }] };
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  assert.equal(h.current.amount_total, 20100);
  assert.deepEqual(h.requests[0].params.line_items.map(line => [line.quantity, line.price_data.unit_amount]), [[2, 5200], [1, 5200], [1, 4500]]);
});
test('Pearl Drift checkout charges CA$62 plus CA$10 shipping and accepts Canadian delivery only', async () => {
  const h = harness({ ...config, shippingCents: 1000 });
  const pearl = products.find(p => p.slug === 'pearl-drift');
  assert.equal(pearl.priceCents, 6200);
  assert.equal(pearl.active, true);
  assert.equal(pearl.placeholder, false);
  const body = { checkoutId, items: [{ slug: pearl.slug, size: 'medium', quantity: 1 }], expectedPrices: { [pearl.slug]: 6200 } };
  for (const country of ['US', 'GB', '']) {
    const response = await handleCheckout(request(body, country), h.checkoutDeps);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'CANADA_ONLY');
  }
  assert.equal((await db.query('SELECT count(*)::integer AS count FROM orders')).rows[0].count, 0);
  assert.equal(h.requests.length, 0);
  const response = await handleCheckout(request(body, 'CA'), h.checkoutDeps);
  assert.equal(response.status, 200);
  assert.match((await response.json()).paymentPath, /^https:\/\/checkout\.stripe\.com/);
  const params = h.requests[0].params;
  assert.equal(params.line_items[0].price_data.unit_amount, 6200);
  assert.equal(params.line_items[0].price_data.currency, 'cad');
  assert.deepEqual(params.shipping_address_collection.allowed_countries, ['CA']);
  assert.equal(params.shipping_options[0].shipping_rate_data.fixed_amount.amount, 1000);
  assert.equal(params.shipping_options[0].shipping_rate_data.fixed_amount.currency, 'cad');
  h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  const paid = await store.getOrderByCheckoutRequest(checkoutId);
  assert.equal(paid.paymentStatus, 'approved');
  assert.equal(paid.totalCents, 6200);
  assert.equal(paid.paidTotalCents, 7200);
});
test('complimentary Canadian shipping creates a zero-cost Stripe rate and records the paid subtotal', async () => {
  const delivery = shippingConfiguration({ STRIPE_SHIPPING_COUNTRIES: 'CA', STRIPE_SHIPPING_CENTS: '1000', FREE_SHIPPING_OFFER_ENABLED: 'true' });
  const h = harness({ ...config, ...delivery });
  const response = await handleCheckout(request(), h.checkoutDeps);
  assert.equal(response.status, 200);
  const params = h.requests[0].params;
  assert.deepEqual(params.shipping_address_collection.allowed_countries, ['CA']);
  assert.equal(params.shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
  assert.equal(params.shipping_options[0].shipping_rate_data.display_name, 'Complimentary shipping within Canada');
  assert.equal(h.current.amount_total, cart.totalCents);
  h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  const paid = await store.getOrderByCheckoutRequest(checkoutId);
  assert.equal(paid.paymentStatus, 'approved');
  assert.equal((await db.query('SELECT shipping_cents FROM orders WHERE order_id = $1', [paid.orderId])).rows[0].shipping_cents, 0);
  assert.equal(paid.paidTotalCents, cart.totalCents);
});
test('Solé checkout sends the selected bracelet size and CA$42 with complimentary Canadian shipping', async () => {
  const sole = products.find(p => p.slug === 'sole');
  assert.equal(sole.priceCents, 4200);
  assert.equal(sole.active, true);
  assert.equal(sole.placeholder, false);
  const delivery = shippingConfiguration({ STRIPE_SHIPPING_COUNTRIES: 'CA', STRIPE_SHIPPING_CENTS: '1000', FREE_SHIPPING_OFFER_ENABLED: 'true' });
  const h = harness({ ...config, ...delivery });
  const body = { checkoutId, items: [{ slug: sole.slug, size: 'medium', quantity: 1 }], expectedPrices: { sole: 4200 } };
  const response = await handleCheckout(request(body), h.checkoutDeps);
  assert.equal(response.status, 200);
  assert.match((await response.json()).paymentPath, /^https:\/\/checkout\.stripe\.com/);
  const params = h.requests[0].params;
  assert.equal(params.line_items[0].price_data.unit_amount, 4200);
  assert.equal(params.line_items[0].price_data.currency, 'cad');
  assert.equal(params.line_items[0].price_data.product_data.name, 'Solé Bracelet');
  assert.equal(params.line_items[0].price_data.product_data.description, 'Bracelet size: 7″');
  assert.deepEqual(params.shipping_address_collection.allowed_countries, ['CA']);
  assert.equal(params.shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
  assert.equal(h.current.amount_total, 4200);
  h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  const paid = await store.getOrderByCheckoutRequest(checkoutId);
  assert.equal(paid.paymentStatus, 'approved');
  assert.equal(paid.totalCents, 4200);
  assert.equal(paid.paidTotalCents, 4200);
});
test('an unpaid checkout with the old shipping fee closes before the free-shipping offer is used', async () => {
  const h = harness({ ...config, shippingCents: 1000 });
  const old = await started(h);
  h.checkoutDeps.stripeConfiguration = () => ({ ...config, shippingCents: 0 });
  const response = await handleCheckout(request(), h.checkoutDeps);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'CHECKOUT_ENDED');
  assert.equal(h.current.status, 'expired');
  assert.equal(h.requests.length, 1);
  assert.equal((await store.getOrder(old.orderId)).paymentStatus, 'expired');
});
test('country rejection preserves an existing checkout and Canadian retries still reuse it', async () => {
  const h = harness(); const active = await started(h);
  for (const country of ['US', 'IN', 'GB', '']) {
    const response = await handleCheckout(request(undefined, country), h.checkoutDeps);
    assert.equal(response.status, 403); assert.equal((await response.json()).code, 'CANADA_ONLY');
    assert.deepEqual(await store.getOrder(active.orderId), active);
    assert.equal(h.requests.length, 1);
  }
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 200);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(await store.getOrder(active.orderId), active);
});
test('cart reporting receives the saved checkout but cannot make a successful checkout fail', async () => {
  const h = harness(); let observed;
  h.checkoutDeps.trackCartCheckout = async (_request, tracking, order) => {
    observed = { tracking, order }; throw new Error('Cart reporting unavailable');
  };
  const response = await handleCheckout(request({ items, checkoutId, cartTracking: { token: 'test-token', revision: 1 } }), h.checkoutDeps);
  assert.equal(response.status, 200);
  assert.match((await response.json()).paymentPath, /^https:\/\/checkout.stripe.com/);
  assert.equal(observed.tracking.token, 'test-token');
  assert.equal(observed.order.checkoutRequestId, checkoutId);
  assert.equal((await db.query('SELECT * FROM orders')).rows.length, 1);
});
test('catalogue and configuration changes cannot reprice an existing checkout', async () => {
  const h = harness(); const initial = await started(h);
  const response = await handleCheckout(request({ checkoutId, items: [{ slug: 'removed-product', quantity: 999, priceCents: 1 }] }), h.checkoutDeps);
  assert.equal(response.status, 200); assert.equal(h.requests.length, 1);
  assert.equal((await store.getOrder(initial.orderId)).totalCents, cart.totalCents);
  const saved = await store.saveCheckoutParams(initial.orderId, { mode: 'subscription' });
  assert.deepEqual(saved, initial.stripeCheckoutParams);
});
test('lost Stripe response retries the same idempotency key without another payment', async () => {
  const h = harness(); const initial = await pending(); const create = h.stripe.checkout.sessions.create; let first = true;
  h.stripe.checkout.sessions.create = async (...args) => { const result = await create(...args); if (first) { first = false; throw new Error('Timeout'); } return result; };
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 503);
  assert.equal((await store.getOrder(initial.orderId)).stripeSessionId, null);
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 200);
  assert.deepEqual(h.requests[0], h.requests[1]);
});
test('failure to associate the Session can be safely retried', async () => {
  const h = harness(); const initial = await pending(); let first = true;
  h.deps.attachCheckoutSession = async (...args) => { if (first) { first = false; throw new Error('DB down'); } return store.attachCheckoutSession(...args); };
  await assert.rejects(checkoutDestination(initial, h.deps));
  await checkoutDestination(await store.getOrder(initial.orderId), h.deps);
  assert.deepEqual(h.requests[0], h.requests[1]);
  await assert.rejects(store.attachCheckoutSession(initial.orderId, 'cs_other'));
});
test('old ambiguous attempt requires reconciliation; only confirmed expiry allows reset', async () => {
  const h = harness(); const initial = await pending();
  await db.query("UPDATE orders SET created_at = now() - interval '25 hours' WHERE order_id = $1", [initial.orderId]);
  const response = await handleCheckout(request(), h.checkoutDeps); assert.equal(response.status, 503);
  assert.equal((await response.json()).code, undefined); assert.equal(h.requests.length, 0);
  await db.query('UPDATE orders SET created_at = now() WHERE order_id = $1', [initial.orderId]);
  const active = await started(h); h.current = { ...h.current, status: 'expired' };
  await assert.rejects(checkoutDestination(active, h.deps), CheckoutExpiredError);
  const ended = await handleCheckout(request(), h.checkoutDeps);
  assert.equal(ended.status, 409); assert.equal((await ended.json()).code, 'CHECKOUT_ENDED');
});
test('cancelled open Session is reused; account switches are rejected', async () => {
  const h = harness(); const active = await started(h);
  assert.match(await checkoutDestination(active, h.deps), /^https:\/\/checkout.stripe.com/); assert.equal(h.requests.length, 1);
  await assert.rejects(checkoutDestination({ ...active, stripeAccountId: 'acct_other' }, h.deps));
  h.stripe.accounts.retrieveCurrent = async () => ({ id: 'acct_other' });
  await assert.rejects(checkoutDestination(active, h.deps));
});
test('unpaid completed event stays processing; signed success stores actual total and delivery details', async () => {
  const h = harness(); const active = await started(h); h.current = { ...h.current, status: 'complete' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  assert.equal((await store.getOrder(active.orderId)).paymentStatus, 'processing');
  assert.match(await checkoutDestination(await store.getOrder(active.orderId), h.deps), /^\/checkout\/status\?token=/);
  h.current = { ...h.current, payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.async_payment_succeeded', h.current), h.deps)).status, 200);
  const saved = await store.getOrder(active.orderId); assert.equal(saved.paymentStatus, 'approved');
  assert.equal(saved.paidTotalCents, cart.totalCents + config.shippingCents);
  const row = (await db.query('SELECT * FROM orders')).rows[0];
  assert.equal(row.customer_email, 'buyer@example.com'); assert.equal(row.shipping_details.address.country, 'CA'); assert.equal(row.order_note, '6 inches');
});
test('duplicates and late failures or expirations cannot downgrade approved orders', async () => {
  const h = harness(); const active = await started(h); h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  for (let i = 0; i < 2; i++) assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  const paid = structuredClone(h.current);
  for (const type of ['checkout.session.expired', 'checkout.session.async_payment_failed']) {
    const stale = { ...paid, status: type.endsWith('expired') ? 'expired' : 'complete', payment_status: 'unpaid' };
    assert.equal((await handleStripeWebhook(webhookRequest(type, stale), h.deps)).status, 200);
  }
  await store.recordStripeStatus(active.orderId, h.current.id, 'declined');
  await store.recordStripeStatus(active.orderId, h.current.id, 'expired');
  assert.equal((await store.getOrder(active.orderId)).paymentStatus, 'approved');
});
test('async failure stays declined when an old unpaid completion arrives later', async () => {
  const h = harness(); const active = await started(h); h.current = { ...h.current, status: 'complete' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.async_payment_failed', h.current), h.deps)).status, 200);
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  assert.equal((await store.getOrder(active.orderId)).paymentStatus, 'declined');
});
test('invalid signature, mismatched order, amount, account and mode never approve', async () => {
  const h = harness(); const active = await started(h); h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(new Request('http://localhost/webhook', { method: 'POST', body: '{}' }), h.deps)).status, 400);
  for (const patch of [{ amount_subtotal: 1 }, { currency: 'usd' }, { livemode: true }, { metadata: { ...h.current.metadata, checkout_request_id: 'other' } }, { id: 'cs_other' }]) {
    assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', { ...h.current, ...patch }), h.deps)).status, 400);
  }
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current, { livemode: true }), h.deps)).status, 400);
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current, { account: 'acct_other' }), h.deps)).status, 400);
  assert.equal((await store.getOrder(active.orderId)).paymentStatus, 'pending');
});
test('missing association and transient DB failures request webhook retries; unrelated events are ignored', async () => {
  const h = harness(); const active = await started(h);
  await db.query('UPDATE orders SET stripe_session_id = NULL WHERE order_id = $1', [active.orderId]);
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 503);
  await store.attachCheckoutSession(active.orderId, h.current.id);
  h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), { ...h.deps, recordStripePayment: async () => { throw new Error('DB unavailable'); } })).status, 503);
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', { ...h.current, metadata: {} }), h.deps)).status, 200);
  assert.equal((await handleStripeWebhook(webhookRequest('customer.created', {}), h.deps)).status, 200);
});
test('historical orders retain their status and never create Stripe Sessions', async () => {
  const h = harness(); const active = await pending();
  await db.query("UPDATE orders SET payment_provider = 'godaddy', godaddy_transaction_id = 'legacy-tx', payment_status = 'approved', stripe_livemode = NULL, stripe_account_id = NULL WHERE order_id = $1", [active.orderId]);
  for (const state of ['approved', 'processing', 'pending', 'declined']) {
    await db.query('UPDATE orders SET payment_status = $1 WHERE order_id = $2', [state, active.orderId]);
    const response = await handleCheckout(request(), { ...h.checkoutDeps, stripeConfiguration: () => { throw new Error('Must not contact Stripe'); } });
    assert.equal(response.status, 200);
    const { paymentPath } = await response.json();
    assert.equal(verifyOrderToken(new URL(paymentPath, config.origin).searchParams.get('token')).orderId, active.orderId);
    assert.equal((await store.getOrder(active.orderId)).paymentStatus, state);
  }
  assert.equal(h.requests.length, 0); assert.equal(retiredCharge().status, 410);
});
test('invalid payload and unavailable configuration fail safely without inserting an order', async () => {
  const h = harness();
  for (const body of [null, {}, { checkoutId: 'not-a-uuid' }]) assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 400);
  assert.equal((await handleCheckout(request({ checkoutId, items: [] }), h.checkoutDeps)).status, 400);
  const response = await handleCheckout(request(), { ...h.checkoutDeps, stripeConfiguration: () => { throw new Error('sk_test_should_not_leak'); } });
  assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /sk_test/);
  assert.equal((await db.query('SELECT * FROM orders')).rows.length, 0);
});


test('selected bracelet sizes remain separate through validation, order storage and Stripe', async () => {
  const h = harness();
  const sizedItems = [{ slug: product.slug, quantity: 1, size: 'small' }, { slug: product.slug, quantity: 2, size: 'large' }];
  const response = await handleCheckout(request({ items: sizedItems, checkoutId }), h.checkoutDeps);
  assert.equal(response.status, 200);
  const saved = await store.getOrderByCheckoutRequest(checkoutId);
  assert.deepEqual(saved.validatedCart.map(line => [line.size, line.quantity]), [['small', 1], ['large', 2]]);
  assert.equal(saved.totalCents, product.priceCents * 3);
  const lines = h.requests[0].params.line_items;
  assert.equal(lines.length, 2);
  assert.equal(lines[0].price_data.product_data.description, 'Bracelet size: 6.5″');
  assert.equal(lines[1].price_data.product_data.description, 'Bracelet size: 7.5″');
  assert.equal(lines[1].price_data.product_data.metadata.size, 'large');
  // A retry with a changed selection must still reuse the original frozen order.
  await handleCheckout(request({ items: [{ slug: product.slug, quantity: 1, size: 'medium' }], checkoutId }), h.checkoutDeps);
  assert.deepEqual((await store.getOrderByCheckoutRequest(checkoutId)).validatedCart, saved.validatedCart);
  assert.equal(h.requests.length, 1);
});

test('checkout rejects invalid sizes before writing orders or calling Stripe', async () => {
  for (const size of ['extra-large', '', null, 7, {}]) {
    const h = harness();
    const response = await handleCheckout(request({ items: [{ slug: product.slug, quantity: 1, size }], checkoutId }), h.checkoutDeps);
    assert.equal(response.status, 400);
    assert.equal(h.requests.length, 0);
    assert.equal((await db.query('SELECT * FROM orders')).rows.length, 0);
  }
});

function savedAttempt() {
  const data = new Map([[CHECKOUT_ATTEMPT_KEY, JSON.stringify({ checkoutId, cartKey: cartKey(items) })]]);
  return { getItem: key => data.get(key) ?? null, removeItem: key => data.delete(key) };
}
const changedItems = [{ slug: product.slug, size: 'small', quantity: 2 }];
const retireRequest = () => request({ action: 'retire', checkoutId, items: changedItems });

test('cancel, empty/rebuild cart, and continue retires the old Session and starts the current selection', async () => {
  const h = harness(); const active = await started(h); const oldSessionId = h.current.id;
  const storage = savedAttempt();
  const send = (_url, init) => handleCheckout(new Request('http://localhost/api/checkout', {
    ...init, headers: { ...init.headers, 'x-vercel-ip-country': 'CA' },
  }), h.checkoutDeps);
  assert.equal(await recoverChangedCheckout(storage, changedItems, send), null);
  assert.equal(readAttempt(storage), null);
  assert.equal((await store.getOrder(active.orderId)).paymentStatus, 'expired');
  assert.equal((await h.stripe.checkout.sessions.retrieve(oldSessionId)).status, 'expired');

  const freshId = '33333333-3333-4333-8333-333333333333';
  const response = await handleCheckout(request({ checkoutId: freshId, items: changedItems }), h.checkoutDeps);
  assert.equal(response.status, 200);
  const fresh = await store.getOrderByCheckoutRequest(freshId);
  assert.notEqual(fresh.stripeSessionId, oldSessionId);
  assert.deepEqual(fresh.validatedCart.map(line => [line.size, line.quantity]), [['small', 2]]);
  // An old tab or late POST can never resurrect the retired checkout.
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 409);
});

test('an unchanged cart reuses the saved attempt without retiring it', async () => {
  const storage = savedAttempt();
  assert.equal(await recoverChangedCheckout(storage, items, () => assert.fail('Must not retire')), null);
  assert.equal(readAttempt(storage).checkoutId, checkoutId);
});

test('retirement reserves a missing attempt so a delayed original request cannot reopen it', async () => {
  const h = harness();
  const response = await handleCheckout(retireRequest(), h.checkoutDeps);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'CHECKOUT_ENDED');
  assert.equal((await store.getOrderByCheckoutRequest(checkoutId)).paymentStatus, 'expired');
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 409);
});

test('retirement recovers a lost create response with the original idempotency key', async () => {
  const h = harness(); const create = h.stripe.checkout.sessions.create;
  h.stripe.checkout.sessions.create = async (...args) => { await create(...args); throw new Error('Lost response'); };
  assert.equal((await handleCheckout(request(), h.checkoutDeps)).status, 503);
  h.stripe.checkout.sessions.create = create;
  assert.equal((await handleCheckout(retireRequest(), h.checkoutDeps)).status, 409);
  assert.deepEqual(h.requests[0], h.requests[1]);
  assert.equal(h.current.status, 'expired');
});

test('retirement works after the old product is removed from the catalogue', async () => {
  const h = harness(); await started(h);
  h.checkoutDeps.getCatalog = async () => [];
  assert.equal((await handleCheckout(retireRequest(), h.checkoutDeps)).status, 409);
  assert.equal(h.current.status, 'expired');
});

for (const payment_status of ['paid', 'unpaid']) {
  test(`payment completing during retirement goes to status (${payment_status})`, async () => {
    const h = harness(); const active = await started(h); const storage = savedAttempt();
    h.stripe.checkout.sessions.expire = async () => {
      h.current = { ...h.current, status: 'complete', payment_status };
      throw new Error('Session completed concurrently');
    };
    const path = await recoverChangedCheckout(storage, changedItems, () => handleCheckout(retireRequest(), h.checkoutDeps));
    assert.match(path, /^\/checkout\/status\?token=/);
    assert.equal(readAttempt(storage).checkoutId, checkoutId);
    assert.equal((await store.getOrder(active.orderId)).paymentStatus, payment_status === 'paid' ? 'approved' : 'processing');
    assert.equal(h.requests.length, 1);
  });
}

test('lost expiration response is reconciled; an open or unreachable Session keeps the attempt', async () => {
  const h = harness(); await started(h); const storage = savedAttempt();
  h.stripe.checkout.sessions.expire = async () => { throw new Error('Unavailable'); };
  await assert.rejects(recoverChangedCheckout(storage, changedItems, () => handleCheckout(retireRequest(), h.checkoutDeps)));
  assert.equal(readAttempt(storage).checkoutId, checkoutId);
  h.stripe.checkout.sessions.expire = async () => { h.current = { ...h.current, status: 'expired' }; throw new Error('Lost response'); };
  assert.equal(await recoverChangedCheckout(storage, changedItems, () => handleCheckout(retireRequest(), h.checkoutDeps)), null);
  assert.equal(readAttempt(storage), null);
});

test('network failures and mismatched acknowledgements never clear the saved attempt', async () => {
  const storage = savedAttempt();
  await assert.rejects(recoverChangedCheckout(storage, changedItems, async () => { throw new Error('Network down'); }));
  assert.equal(readAttempt(storage).checkoutId, checkoutId);
  await assert.rejects(recoverChangedCheckout(storage, changedItems, async () => Response.json({ code: 'CHECKOUT_ENDED', checkoutId: 'other' }, { status: 409 })));
  assert.equal(readAttempt(storage).checkoutId, checkoutId);
});

test('retirement rejects mismatched Stripe identity and old ambiguous attempts', async () => {
  const h = harness(); const active = await started(h);
  h.current = { ...h.current, metadata: {} };
  assert.equal((await handleCheckout(retireRequest(), h.checkoutDeps)).status, 503);
  assert.equal((await store.getOrder(active.orderId)).paymentStatus, 'pending');
  await db.query("UPDATE orders SET stripe_session_id = NULL, created_at = now() - interval '25 hours' WHERE order_id = $1", [active.orderId]);
  assert.equal((await handleCheckout(retireRequest(), h.checkoutDeps)).status, 503);
  assert.equal(h.requests.length, 1);
});


test('Boxing Day sale runs for December 26 and 27 in Vancouver, with an exclusive midnight cutoff', () => {
  assert.equal(boxingDaySaleActive(BOXING_DAY_START - 1), false);
  assert.equal(boxingDaySaleActive(BOXING_DAY_START), true);
  assert.equal(boxingDaySaleActive(BOXING_DAY_END - 1), true);
  assert.equal(boxingDaySaleActive(BOXING_DAY_END), false);
  assert.equal(new Date(BOXING_DAY_END).toISOString(), '2026-12-28T08:00:00.000Z');
  assert.equal(boxingDayUnitPrice(5200), 4160);
  assert.equal(boxingDayUnitPrice(4500), 3600);
  assert.equal(boxingDayUnitPrice(1001), 801);
});

test('Boxing Day automatically discounts every bracelet once in CAD and preserves Canadian shipping', async () => {
  const h = harness({ ...config, shippingCents: 0 });
  h.checkoutDeps.boxingDaySaleActive = () => true;
  const allItems = products.filter(p => p.active && !p.placeholder).map(p => ({ slug: p.slug, size: 'small', quantity: 1 }));
  const body = { checkoutId, items: allItems, promoCode: 'WATER10', discountCents: 999999 };
  for (const country of ['US', 'GB', '']) assert.equal((await handleCheckout(request(body, country), h.checkoutDeps)).status, 403);
  assert.equal(h.requests.length, 0);
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  const params = h.requests[0].params;
  assert.deepEqual(params.shipping_address_collection.allowed_countries, ['CA']);
  assert.equal(params.shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
  for (const [i, item] of allItems.entries()) {
    const p = products.find(p => p.slug === item.slug);
    assert.equal(params.line_items[i].price_data.unit_amount, boxingDayUnitPrice(p.priceCents));
    assert.equal(params.line_items[i].price_data.currency, 'cad');
    assert.match(params.line_items[i].price_data.product_data.description, /BOXING20: 20% off applied/);
  }
  const expected = allItems.reduce((sum, item) => sum + boxingDayUnitPrice(products.find(p => p.slug === item.slug).priceCents), 0);
  assert.equal(h.current.amount_total, expected);
  assert.equal((await handleCheckout(request({ ...body, promoCode: BOXING_DAY_CODE }), h.checkoutDeps)).status, 200);
  assert.equal(h.requests.length, 1);
  h.current = { ...h.current, status: 'complete', payment_status: 'paid' };
  assert.equal((await handleStripeWebhook(webhookRequest('checkout.session.completed', h.current), h.deps)).status, 200);
  const paid = await store.getOrderByCheckoutRequest(checkoutId);
  assert.equal(paid.paymentStatus, 'approved');
  assert.equal(paid.paidTotalCents, expected);
  assert.ok(paid.validatedCart.every(line => line.promoCode === BOXING_DAY_CODE && line.originalUnitPriceCents));
});

test('Boxing Day rounds unit prices once, respects quantities, sizes and paid shipping', async () => {
  const h = harness({ ...config, shippingCents: 1000 });
  h.checkoutDeps.boxingDaySaleActive = () => true;
  const body = { checkoutId, items: [{ slug: 'midnight-tide', size: 'small', quantity: 2, priceCents: 1 }, { slug: 'midnight-tide', size: 'large', quantity: 1 }, { slug: 'rosewater-pearl', size: 'small', quantity: 2 }] };
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  assert.deepEqual(h.requests[0].params.line_items.map(line => [line.quantity, line.price_data.unit_amount]), [[2, 4160], [1, 4160], [2, 3600]]);
  assert.equal(h.current.amount_subtotal, 19680);
  assert.equal(h.current.amount_total, 20680);
});

test('expired Boxing Day cannot create a discounted session; existing sessions retain their frozen prices', async () => {
  const h = harness(); h.checkoutDeps.boxingDaySaleActive = () => false;
  const body = { checkoutId, items, promoCode: BOXING_DAY_CODE };
  const expired = await handleCheckout(request(body), h.checkoutDeps);
  assert.equal(expired.status, 400); assert.equal((await expired.json()).code, 'PROMO_EXPIRED');
  assert.equal(h.requests.length, 0);
  h.checkoutDeps.boxingDaySaleActive = () => true;
  assert.equal((await handleCheckout(request({ checkoutId, items }), h.checkoutDeps)).status, 200);
  const frozen = h.current.amount_total;
  h.checkoutDeps.boxingDaySaleActive = () => false;
  assert.equal((await handleCheckout(request(body), h.checkoutDeps)).status, 200);
  assert.equal(h.current.amount_total, frozen); assert.equal(h.requests.length, 1);
});

test('switching an existing full-price checkout to Boxing Day retires it before a discounted attempt', async () => {
  const h = harness(); const previous = await started(h); const storage = savedAttempt();
  h.checkoutDeps.boxingDaySaleActive = () => true;
  const send = (_url, init) => handleCheckout(new Request('http://localhost/api/checkout', { ...init, headers: { ...init.headers, 'x-vercel-ip-country': 'CA' } }), h.checkoutDeps);
  assert.equal(await recoverChangedCheckout(storage, items, send, BOXING_DAY_CODE), null);
  assert.equal(readAttempt(storage), null);
  assert.equal((await store.getOrder(previous.orderId)).paymentStatus, 'expired');
});
