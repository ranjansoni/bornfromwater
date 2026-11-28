"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { type Product } from "@/lib/products";
import { usePathname } from 'next/navigation';
import { observeCart } from '@/lib/cart-tracking-client';
import { LOCATION_UNAVAILABLE_MESSAGE, type PurchaseEligibility } from '@/lib/purchase-policy';

import { DEFAULT_SIZE, isBraceletSize, sizeLabel, type BraceletSize } from "@/lib/bracelet-sizes";

const STORAGE_KEY = "born-from-water-cart-v1";
const PROMO_STORAGE_KEY = "born-from-water-promo-v1";
const MAX_QUANTITY = 10;

export type CartItem = { slug: string; size: BraceletSize; quantity: number };
export type CartLine = CartItem & { product: Product };
type CatalogResponse = { products: Product[]; purchaseEligibility: PurchaseEligibility };

type CartContextValue = {
  items: CartItem[];
  lines: CartLine[];
  itemCount: number;
  totalCents: number;
  promoCode: string;
  setPromoCode: (code: string) => void;
  promoInput: string;
  setPromoInput: (code: string) => void;
  ready: boolean;
  purchaseEligibility: PurchaseEligibility;
  unavailableItems: CartItem[];
  getProduct: (slug: string) => Product | undefined;
  refreshCatalog: () => Promise<CatalogResponse>;
  addItem: (slug: string, size: BraceletSize) => Promise<boolean>;
  setQuantity: (slug: string, size: BraceletSize, quantity: number) => Promise<void>;
  removeItem: (slug: string, size: BraceletSize) => void;
  clearCart: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

function sanitizeItems(value: unknown): CartItem[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (
      typeof item !== "object" ||
      item === null ||
      !("slug" in item) ||
      !("quantity" in item) ||
      typeof item.slug !== "string" ||
      typeof item.quantity !== "number" ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_QUANTITY ||
      !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(item.slug)
    ) {
      return [];
    }

    const size = "size" in item ? item.size : DEFAULT_SIZE;
    if (!isBraceletSize(size)) return [];
    return [{ slug: item.slug, size, quantity: item.quantity }];
  });
}

export function CartProvider({ children, initialProducts, initialPurchaseEligibility }: {
  children: ReactNode; initialProducts: Product[]; initialPurchaseEligibility: PurchaseEligibility;
}) {
  const [products, setProducts] = useState(initialProducts);
  const [purchaseEligibility, setPurchaseEligibility] = useState(initialPurchaseEligibility);
  const path = usePathname();
  const getProduct = useCallback((slug: string) => products.find(p => p.slug === slug), [products]);
  const refreshCatalog = useCallback(async () => {
    try {
      const response = await fetch('/api/catalog', { cache: 'no-store' });
      if (!response.ok) throw new Error('Could not refresh the catalogue. Please reload and try again.');
      const data: CatalogResponse = await response.json();
      if (!Array.isArray(data.products) || typeof data.purchaseEligibility?.allowed !== 'boolean') throw new Error('Please reload and try again.');
      setProducts(data.products);
      setPurchaseEligibility(data.purchaseEligibility);
      return data;
    } catch (error) {
      setPurchaseEligibility({ allowed: false, message: LOCATION_UNAVAILABLE_MESSAGE });
      throw error;
    }
  }, []);
  const [items, setItems] = useState<CartItem[]>([]);
  const [promoCode, setPromoCode] = useState("");
  const [promoInput, setPromoInput] = useState("");
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<{
    productName: string;
    quantity: number;
  } | null>(null);

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void refreshCatalog().catch(() => {}); };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [path, refreshCatalog]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        setItems(sanitizeItems(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")));
        const savedPromo = sessionStorage.getItem(PROMO_STORAGE_KEY) === "WATER10" ? "WATER10" : "";
        setPromoCode(savedPromo);
        setPromoInput(savedPromo);
      } catch {
        setItems([]);
      }
      setReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (ready) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch { /* Keep shopping available without browser storage. */ }
    }
  }, [items, ready]);

  useEffect(() => {
    if (ready) {
      try { sessionStorage.setItem(PROMO_STORAGE_KEY, promoCode); } catch { /* Retain the code in memory when storage is unavailable. */ }
    }
  }, [promoCode, ready]);

  useEffect(() => {
    if (!ready || !purchaseEligibility.allowed) return;
    const record = () => observeCart(items);
    const sync = () => { if (document.visibilityState === 'visible') observeCart(items); };
    const timer = window.setTimeout(record, 400);
    const heartbeat = items.length ? window.setInterval(sync, 5 * 60 * 1000) : undefined;
    window.addEventListener('pagehide', record);
    document.addEventListener('visibilitychange', record);
    return () => {
      window.clearTimeout(timer); window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', record);
      document.removeEventListener('visibilitychange', record);
    };
  }, [items, ready, purchaseEligibility.allowed]);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      try { setItems(sanitizeItems(JSON.parse(event.newValue ?? '[]'))); } catch { /* Ignore malformed cross-tab storage. */ }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const addItem = useCallback(async (slug: string, size: BraceletSize) => {
    if (!purchaseEligibility.allowed) return false;
    let latest;
    try { latest = await refreshCatalog(); } catch { return false; }
    const product = latest.products.find(p => p.slug === slug);
    if (!latest.purchaseEligibility.allowed || !product?.active || product.placeholder) return false;
    const quantity = Math.min(
      MAX_QUANTITY,
      (items.find((item) => item.slug === slug && item.size === size)?.quantity ?? 0) + 1,
    );

    setItems((current) => {
      const existing = current.find((item) => item.slug === slug && item.size === size);
      if (!existing) return [...current, { slug, size, quantity: 1 }];
      return current.map((item) =>
        item.slug === slug && item.size === size
          ? { ...item, quantity: Math.min(MAX_QUANTITY, item.quantity + 1) }
          : item,
      );
    });
    setNotice({ productName: `${product.name} · ${sizeLabel(size)}`, quantity });
    return true;
  }, [items, purchaseEligibility.allowed, refreshCatalog]);

  const setQuantity = useCallback(async (slug: string, size: BraceletSize, quantity: number) => {
    if (!Number.isInteger(quantity)) return;
    if (quantity < 1) {
      setItems((current) => current.filter((item) => !(item.slug === slug && item.size === size)));
      return;
    }
    if (quantity > (items.find(item => item.slug === slug && item.size === size)?.quantity ?? 0)) {
      if (!purchaseEligibility.allowed) return;
      let latest;
      try { latest = await refreshCatalog(); } catch { return; }
      const product = latest.products.find(p => p.slug === slug);
      if (!latest.purchaseEligibility.allowed || !product?.active || product.placeholder) return;
    }
    setItems((current) =>
      current.map((item) =>
        item.slug === slug && item.size === size
          ? { ...item, quantity: Math.min(MAX_QUANTITY, quantity) }
          : item,
      ),
    );
  }, [items, purchaseEligibility.allowed, refreshCatalog]);

  const removeItem = useCallback((slug: string, size: BraceletSize) => {
    setItems((current) => current.filter((item) => !(item.slug === slug && item.size === size)));
  }, []);

  const clearCart = useCallback(() => { setItems([]); setPromoCode(""); setPromoInput(""); }, []);

  const value = useMemo<CartContextValue>(() => {
    const lines = items.flatMap((item) => {
      const product = getProduct(item.slug);
      return product?.active && !product.placeholder ? [{ ...item, product }] : [];
    });

    return {
      items,
      promoCode,
      setPromoCode,
      promoInput,
      setPromoInput,
      lines,
      unavailableItems: items.filter(item => !lines.some(line => line.slug === item.slug && line.size === item.size)),
      getProduct,
      refreshCatalog,
      itemCount: items.reduce((sum, line) => sum + line.quantity, 0),
      totalCents: lines.reduce(
        (sum, line) => sum + line.product.priceCents * line.quantity,
        0,
      ),
      ready,
      purchaseEligibility,
      addItem,
      setQuantity,
      removeItem,
      clearCart,
    };
  }, [items, promoCode, promoInput, ready, purchaseEligibility, addItem, setQuantity, removeItem, clearCart, getProduct, refreshCatalog]);

  return (
    <CartContext.Provider value={value}>
      {children}
      {notice ? (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="fixed inset-x-4 bottom-4 z-[100] border-2 border-divider bg-sand p-4 shadow-[6px_6px_0_#9ca3a3] sm:right-6 sm:left-auto sm:w-[420px]"
        >
          <div className="flex items-start justify-between gap-5">
            <div>
              <p className="text-[13px] leading-[1.5] font-extrabold">
                ✓ {notice.productName}
              </p>
              <p className="mt-1 text-[13px] text-mid">
                {notice.quantity === 1
                  ? "Added to your cart."
                  : `Quantity updated to ${notice.quantity}.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss cart notification"
              className="text-[18px] leading-none text-mid hover:text-ink"
            >
              ×
            </button>
          </div>
          <Link
            href="/cart"
            onClick={() => setNotice(null)}
            className="mt-3 inline-block text-[12px] font-extrabold tracking-[0.12em] text-accent-700 uppercase hover:text-accent hover:underline"
          >
            View cart →
          </Link>
        </div>
      ) : null}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used inside CartProvider");
  return context;
}
