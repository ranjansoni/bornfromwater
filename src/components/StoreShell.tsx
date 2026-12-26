'use client';
import { BoxingDaySaleProvider, BoxingDaySaleBanner } from './BoxingDaySale';
import { usePathname } from 'next/navigation';
import { CartProvider, useCart } from './CartProvider';
import { Header } from './Header';
import { Footer } from './Footer';
import type { Product } from '@/lib/products';
import type { PurchaseEligibility } from '@/lib/purchase-policy';

export function StoreShell({ children, products, purchaseEligibility, complimentaryShipping, saleActive = false }: { children: React.ReactNode; products: Product[]; purchaseEligibility: PurchaseEligibility; complimentaryShipping: boolean; saleActive?: boolean }) {
  const path = usePathname();
  if (path === '/admin' || path.startsWith('/admin/')) return <>{children}</>;
  return <BoxingDaySaleProvider initialActive={saleActive}><CartProvider initialProducts={products} initialPurchaseEligibility={purchaseEligibility}><Header /><BoxingDaySaleBanner />{complimentaryShipping && <p className="rule-b bg-accent-100 px-6 py-3 text-center text-[13px] font-semibold leading-relaxed text-accent-700 md:px-12">A little extra love — complimentary shipping within Canada for a limited time.</p>}<PurchaseNotice /><main>{children}</main><Footer /></CartProvider></BoxingDaySaleProvider>;
}

function PurchaseNotice() {
  const { purchaseEligibility } = useCart();
  if (purchaseEligibility.allowed) return null;
  return <p role="status" className="rule-b bg-surface px-6 py-4 text-[13px] leading-relaxed text-ink md:px-12">{purchaseEligibility.message}</p>;
}
