import type { Metadata } from "next";
import { boxingDaySaleActive } from '@/lib/boxing-day-sale';
import localFont from "next/font/local";
import { StoreAnalytics } from "@/components/StoreAnalytics";
import { StoreShell } from "@/components/StoreShell";
import "./globals.css";
import { getPublicCatalog } from "@/lib/catalog-store";
import { headers } from 'next/headers';
import { purchaseEligibility } from '@/lib/purchase-location';
import { shippingConfiguration } from '@/lib/shipping-config';
export const dynamic = "force-dynamic";

const archivo = localFont({
  src: "./fonts/archivo-variable.ttf",
  weight: "100 900",
  style: "normal",
  variable: "--font-archivo",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://bornfromwater.ca"),
  title: {
    default: "Born From Water — Handcrafted gold-filled gemstone bracelets",
    template: "%s — Born From Water",
  },
  description:
    "Inspired by the ocean. Handcrafted with purpose. Genuine gemstones on 14k gold-filled, finished by hand in Vancouver, Canada.",
  verification: {
    google: "89BwsfRezzQEawz5XOhCo1XZLrKl4E-HhFopZPgBx00",
  },
  openGraph: {
    type: "website",
    locale: "en_CA",
    siteName: "Born From Water",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const products = await getPublicCatalog();
  const eligibility = purchaseEligibility(await headers());
  return (
    <html lang="en-CA" className={archivo.variable}>
      <body>
        <StoreShell saleActive={boxingDaySaleActive()} products={products} purchaseEligibility={eligibility} complimentaryShipping={shippingConfiguration().complimentaryShipping}>{children}</StoreShell>
      </body>
      <StoreAnalytics />
    </html>
  );
}
