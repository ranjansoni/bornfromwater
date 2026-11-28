"use client";

import Image from "next/image";
import Link from "next/link";
import { cartLineKey, sizeLabel } from "@/lib/bracelet-sizes";
import { useState } from "react";
import { cartKey, CHECKOUT_ATTEMPT_KEY, forgetAttempt, readAttempt } from "@/lib/checkout-attempt";
import { useCart } from "@/components/CartProvider";
import { cardImage, formatCad } from "@/lib/products";
import { checkoutCartTracking } from '@/lib/cart-tracking-client';
import { recoverChangedCheckout } from '@/lib/checkout-recovery';
import { braceletPromotionActive, normalizePromoCode, promotionalUnitPrice } from '@/lib/bracelet-promotion';

export function CartView({ checkout = false, shipping }: {
  checkout?: boolean;
  shipping: { shippingCents: number; complimentaryShipping: boolean; automaticTax: boolean };
}) {
  const { items, lines, totalCents, ready, setQuantity, removeItem, unavailableItems, refreshCatalog, purchaseEligibility,
    promoCode, setPromoCode, promoInput, setPromoInput } = useCart();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [endedAttempt, setEndedAttempt] = useState<string | null>(null);
  const [promoError, setPromoError] = useState("");
  const discountedSubtotal = promoCode
    ? lines.reduce((sum, line) => sum + promotionalUnitPrice(line.product.priceCents) * line.quantity, 0)
    : totalCents;
  const savings = totalCents - discountedSubtotal;

  async function beginPayment() {
    if (!purchaseEligibility.allowed) { setError(purchaseEligibility.message ?? 'Shopping is currently available only within Canada.'); return; }
    setSubmitting(true);
    setError("");

    try {
      const previousPayment = await recoverChangedCheckout(sessionStorage, items, fetch, promoCode);
      if (previousPayment) {
        window.location.assign(previousPayment);
        return;
      }
      const stored = readAttempt(sessionStorage);
      const checkoutId = stored?.checkoutId ?? crypto.randomUUID();
      sessionStorage.setItem(
        CHECKOUT_ATTEMPT_KEY,
        JSON.stringify({ cartKey: stored?.cartKey ?? cartKey(items), checkoutId, promoCode }),
      );

      const checkoutItems = stored ? JSON.parse(stored.cartKey) : items;
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: checkoutItems, checkoutId, promoCode,
          expectedPrices: Object.fromEntries(lines.map(line => [line.slug, line.product.priceCents])),
          cartTracking: checkoutCartTracking(items, checkoutItems) }),
      });
      const result = (await response.json()) as { paymentPath?: string; error?: string; code?: string; checkoutId?: string };
      if (result.code === 'CATALOG_CHANGED') {
        forgetAttempt(sessionStorage, checkoutId);
        await refreshCatalog();
      }
      if (result.code === 'CANADA_ONLY') await refreshCatalog().catch(() => {});
      if (result.code === "CHECKOUT_ENDED" && result.checkoutId === checkoutId) setEndedAttempt(checkoutId);
      if (!response.ok || !result.paymentPath) {
        throw new Error(result.error ?? "Checkout could not be started.");
      }
      window.location.assign(result.paymentPath);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Checkout could not be started.");
      setSubmitting(false);
    }
  }

  if (!ready) {
    return <p className="px-6 py-16 text-mid md:px-12">Loading your cart…</p>;
  }

  if (lines.length === 0 && unavailableItems.length === 0) {
    return (
      <section className="px-6 py-16 md:px-12">
        <h1 className="text-[38px] font-extrabold tracking-[-0.03em]">Your cart is empty.</h1>
        <Link
          href="/"
          className="mt-7 inline-flex bg-accent px-[22px] py-[14px] text-[13px] font-extrabold tracking-[0.1em] text-sand uppercase hover:bg-accent-600"
        >
          Browse the shop
        </Link>
      </section>
    );
  }

  return (
    <section className="px-6 py-12 md:px-12 md:py-16">
      <p className="text-[12px] tracking-[0.16em] text-accent-700 uppercase">
        {checkout ? "Checkout" : "Your selection"}
      </p>
      <h1 className="mt-3 text-[38px] font-extrabold tracking-[-0.03em] md:text-[54px]">
        {checkout ? "Review your order." : "Your cart."}
      </h1>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_360px]">
        <div className="rule-t">
          {unavailableItems.map(item => <div key={cartLineKey(item.slug, item.size)} className="rule-b py-5">
            <p className="text-[14px]">{item.slug.replace(/-/g, ' ')} ({sizeLabel(item.size)}) is no longer available. Remove it to continue.</p>
            <button type="button" onClick={() => removeItem(item.slug, item.size)} className="mt-3 text-[12px] text-accent-700 underline">Remove unavailable item</button>
          </div>)}
          {lines.map(({ product, quantity, size }) => {
            const image = cardImage(product);
            return (
              <article
                key={cartLineKey(product.slug, size)}
                className="rule-b grid grid-cols-[96px_1fr] gap-5 py-5 sm:grid-cols-[128px_1fr_auto]"
              >
                <Link
                  href={`/shop/${product.slug}`}
                  className="relative aspect-square overflow-hidden bg-surface"
                >
                  {image && (
                    <Image src={image.src} alt="" fill sizes="128px" className="object-cover" />
                  )}
                </Link>
                <div>
                  <h2 className="text-[18px] font-extrabold">{product.name}</h2>
                  <p className="mt-1 text-[13px] text-mid">{product.sku}</p>
                  <p className="mt-1 text-[14px] font-semibold">Size: {sizeLabel(size)}</p>
                  <p className="mt-2 text-[14px]">
                    {promoCode ? <><s className="mr-2 text-mid">{formatCad(product.priceCents)}</s>
                      <span className="font-bold text-accent-700">{formatCad(promotionalUnitPrice(product.priceCents))} CAD</span></>
                      : `${formatCad(product.priceCents)} CAD`}
                  </p>
                  {promoCode && <p className="mt-1 text-[12px] text-accent-700">10% off with WATER10</p>}
                  {!checkout && (
                    <div className="mt-4 flex items-center gap-3">
                      <label htmlFor={`quantity-${cartLineKey(product.slug, size)}`} className="text-[12px] uppercase">
                        Qty
                      </label>
                      <input
                        id={`quantity-${cartLineKey(product.slug, size)}`}
                        type="number"
                        min="1"
                        max={purchaseEligibility.allowed ? 10 : quantity}
                        value={quantity}
                        onChange={(event) => setQuantity(product.slug, size, Number(event.target.value))}
                        className="w-16 border-2 border-divider bg-transparent px-2 py-1"
                      />
                      <button
                        type="button"
                        onClick={() => removeItem(product.slug, size)}
                        className="text-[12px] text-accent-700 underline"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
                <p className="col-start-2 text-[15px] font-extrabold sm:col-start-auto">
                  {formatCad((promoCode ? promotionalUnitPrice(product.priceCents) : product.priceCents) * quantity)}
                </p>
              </article>
            );
          })}
        </div>

        <aside className="h-fit border-2 border-divider p-6">
          {
            <form className="mb-6" onSubmit={(event) => {
              event.preventDefault();
              try {
                const code = normalizePromoCode(promoInput);
                if (!code) throw new Error("Enter a promo code.");
                if (!braceletPromotionActive()) throw new Error("The WATER10 offer has ended.");
                setPromoCode(code);
                setPromoInput(code);
                setPromoError("");
              } catch (caught) {
                setPromoError((caught as Error).message);
              }
            }}>
              <label htmlFor="promo-code" className="text-[13px] font-bold">Promo code</label>
              <p id="promo-hint" className="mt-1 text-[13px] text-mid">Use WATER10 for 10% off any bracelet.</p>
              <div className="mt-3 flex gap-2">
                <input id="promo-code" value={promoInput} maxLength={40} disabled={submitting}
                  onChange={(event) => { setPromoInput(event.target.value); setPromoError(""); }}
                  aria-describedby="promo-hint" autoCapitalize="characters" spellCheck={false}
                  className="min-w-0 flex-1 border-2 border-divider bg-transparent px-3 py-2 text-[14px]" />
                <button type="submit" disabled={submitting} className="border-2 border-divider px-3 py-2 text-[13px] font-bold">Apply</button>
              </div>
              {promoError && <p role="alert" className="mt-2 text-[13px] text-accent-700">{promoError}</p>}
              {promoCode && <p role="status" className="mt-3 text-[13px] text-accent-700">
                WATER10 applied — 10% off bracelets.
                <button type="button" disabled={submitting} onClick={() => { setPromoCode(""); setPromoInput(""); setPromoError(""); }} className="ml-2 underline">Remove code</button>
              </p>}
            </form>
          }
          <dl className="space-y-3 text-[14px]">
            <div className="flex justify-between gap-4">
              <dt>Subtotal</dt>
              <dd>{formatCad(totalCents)} CAD</dd>
            </div>
            {promoCode && <div className="flex justify-between gap-4 text-accent-700">
              <dt>WATER10 · 10% off</dt>
              <dd className="shrink-0">−{formatCad(savings)} CAD</dd>
            </div>}
            <div className="flex justify-between gap-4">
              <dt>{shipping.complimentaryShipping ? "Complimentary shipping · Canada" : "Flat shipping · Canada"}</dt>
              <dd className="shrink-0">{shipping.complimentaryShipping ? "Free" : `${formatCad(shipping.shippingCents)} CAD`}</dd>
            </div>
            <div className="rule-t flex justify-between gap-4 pt-4 text-[18px] font-extrabold">
              <dt>Estimated total</dt>
              <dd className="shrink-0">{formatCad(discountedSubtotal + shipping.shippingCents)} CAD</dd>
            </div>
          </dl>
          <p className="mt-3 text-[13px] leading-[1.55] text-mid">
            Handcrafted to order. Ships within 3–5 business days. {shipping.complimentaryShipping ? "Complimentary shipping within Canada for a limited time." : "Shipping within Canada only."} All prices are in CAD.
            {shipping.automaticTax && " Any applicable tax is calculated at payment."}
            {" Pay securely with Stripe; your final total is confirmed before you pay."}
          </p>
          <p className="mt-3 text-[12px] leading-[1.55] text-mid">We record anonymous cart activity to understand unfinished checkouts. <Link href="/care#cart-privacy" className="underline">About cart privacy</Link></p>
          {error && (
            <p role="alert" className="mt-5 border-2 border-accent bg-accent-100 p-3 text-[13px]">
              {error}
            </p>
          )}
          {endedAttempt && (
            <button type="button" disabled={submitting || !purchaseEligibility.allowed} onClick={() => {
              forgetAttempt(sessionStorage, endedAttempt);
              setEndedAttempt(null);
              setError("");
              void beginPayment();
            }} className="mt-4 text-accent-700 underline">
              Start a new checkout
            </button>
          )}
          {checkout ? (
            <button
              type="button"
              onClick={() => beginPayment()}
              disabled={submitting || unavailableItems.length > 0 || !purchaseEligibility.allowed || promoInput.trim().toUpperCase() !== promoCode}
              className="mt-6 w-full bg-accent px-5 py-[14px] text-left text-[13px] font-extrabold tracking-[0.1em] text-sand uppercase hover:bg-accent-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {!purchaseEligibility.allowed ? 'Canada only' : submitting ? "Preparing secure payment…" : "Continue to payment"}
            </button>
          ) : !purchaseEligibility.allowed || promoInput.trim().toUpperCase() !== promoCode ? (
            <button type="button" disabled className="mt-6 w-full cursor-not-allowed bg-accent px-5 py-[14px] text-left text-[13px] font-extrabold tracking-[0.1em] text-sand uppercase opacity-60">{!purchaseEligibility.allowed ? 'Canada only' : 'Apply or clear your promo code'}</button>
          ) : (
            <Link
              href="/checkout"
              className="mt-6 block bg-accent px-5 py-[14px] text-[13px] font-extrabold tracking-[0.1em] text-sand uppercase hover:bg-accent-600"
            >
              Checkout
            </Link>
          )}
          {checkout && (
            <Link href="/cart" className="mt-4 block text-[12px] text-accent-700 underline">
              Return to cart
            </Link>
          )}
        </aside>
      </div>
    </section>
  );
}
