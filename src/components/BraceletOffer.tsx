import { formatCad } from "@/lib/products";
import { braceletPromotionActive, promotionalUnitPrice } from "@/lib/bracelet-promotion";

export function BraceletOffer({ priceCents }: { priceCents: number }) {
  if (!braceletPromotionActive()) return null;
  return (
    <div className="mt-2 text-[13px] leading-relaxed text-accent-700">
      <p className="font-bold">{formatCad(promotionalUnitPrice(priceCents))} CAD with WATER10</p>
      <p>10% off at checkout with code WATER10</p>
    </div>
  );
}
