'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { boxingDaySaleActive, boxingDayUnitPrice } from '@/lib/boxing-day-sale';
import { formatCad } from '@/lib/products';

const SaleContext = createContext(false);

export function BoxingDaySaleProvider({ children, initialActive }: {
  children: React.ReactNode; initialActive: boolean;
}) {
  const [active, setActive] = useState(initialActive);
  useEffect(() => {
    const timer = setInterval(() => setActive(boxingDaySaleActive()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <SaleContext.Provider value={active}>{children}</SaleContext.Provider>;
}

export function useBoxingDaySale() { return useContext(SaleContext); }

export function BoxingDaySaleBanner() {
  const active = useBoxingDaySale();
  if (!active) return null;
  return <section aria-label="Boxing Day sale" className="rule-b bg-ink px-6 py-7 text-center text-white md:px-12">
    <p className="text-[11px] font-bold uppercase tracking-[0.16em]">Born From Water Boxing Day Sale</p>
    <p className="mt-2 text-[30px] font-extrabold leading-tight md:text-[38px]">20% off all bracelets</p>
    <p className="mt-2 text-[14px] leading-relaxed">December 26 &amp; 27 · Automatically applied at checkout. No code needed.</p>
    <Link href="/#shop" className="mt-4 inline-block border-b border-current pb-1 text-[12px] font-bold uppercase tracking-[0.12em]">Shop the collection →</Link>
  </section>;
}

export function ProductPrice({ cents, className = '' }: { cents: number; className?: string }) {
  const active = useBoxingDaySale();
  return <div className={className}>
    {active ? <>
      <span className="mr-2 text-[0.8em] font-normal text-mid line-through"><span className="sr-only">Regular price </span>{formatCad(cents)}</span>
      <span><span className="sr-only">Sale price </span>{formatCad(boxingDayUnitPrice(cents))} CAD</span>
      <p className="mt-1 text-[12px] font-semibold text-accent-700">20% off · Applied automatically at checkout</p>
    </> : <span>{formatCad(cents)} CAD</span>}
  </div>;
}
