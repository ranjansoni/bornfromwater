import { getPublicCatalog } from "@/lib/catalog-store";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/Button";
import { ProductGrid } from "@/components/ProductGrid";
import { TIDE_LIVE } from "@/lib/products";
import { braceletPromotionActive } from "@/lib/bracelet-promotion";

const stats = [
  { n: "14k", label: "Gold-filled" },
  { n: "Everyday", label: "Thoughtful wear" },
  { n: "Vancouver", label: "Handcrafted with Intention" },
];

const care = [
  {
    kicker: "01 — Materials",
    h: "Genuine 14k gold-filled",
    p: "The warmth of real gold, crafted for everyday wear.",
  },
  {
    kicker: "02 — Everyday Wear",
    h: "Water-resistant. Tarnish-resistant.",
    p: "Made to be worn and enjoyed, with a little care along the way.",
  },
  {
    kicker: "03 — Care",
    h: "Simple care, lasting beauty",
    p: "Wipe gently after wear and store separately in your pouch or box.",
  },
];

const reviews = [
  {
    date: "August 27, 2026",
    quote:
      "Beautifully designed! Loved the sparkle of the stones, especially when I wore it during sunny days. Worth it!",
  },
  {
    date: "August 15, 2026",
    quote:
      "The quality and fitting of this bracelet was perfect. The materials feel premium and the packaging was very nice as well. Will definitely be buying again!",
  },
];

export default async function Home() {
  const liveProducts = await getPublicCatalog();
  // ProductGrid pins Pearl Drift and Still Within first; place Solé next.
  const homeProducts = [
    ...liveProducts.filter(product => product.slug === "sole"),
    ...liveProducts.filter(product => product.slug !== "sole"),
  ];
  const signatureCount = liveProducts.filter(p => p.collection === "signature").length;
  return (
    <>
      {braceletPromotionActive() && <section
        aria-labelledby="bracelet-offer-title"
        className="rule-b flex flex-col items-start justify-between gap-6 bg-deep px-6 py-8 text-sand md:flex-row md:items-center md:px-12 md:py-10"
      >
        <div>
          <p className="text-[11px] font-semibold tracking-[0.18em] text-sun uppercase">
            A little gift from us
          </p>
          <h2 id="bracelet-offer-title" className="mt-3 text-[40px] leading-none font-extrabold tracking-[-0.03em] md:text-[56px]">
            Enjoy 10% off
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-sand/85">
            All bracelets
          </p>
          <p className="mt-2 text-[14px] leading-relaxed text-sand/85">
            Use code <strong className="font-extrabold text-sun">WATER10</strong> at checkout to receive 10% off.
          </p>
          <p className="mt-2 text-[12px] leading-relaxed text-sand/85">
            Limited-time offer · Ends November 30 at 11:59 p.m. Pacific Time
          </p>
        </div>
        <Button href="#shop" className="shrink-0">
          Shop the collection <span aria-hidden="true" className="ml-4">→</span>
        </Button>
      </section>}

      <section className="rule-b grid grid-cols-1 md:grid-cols-2">
        <div className="flex flex-col items-start justify-center gap-5 px-6 py-9 md:px-12 md:py-12">
          <p className="max-w-[34ch] text-[11px] tracking-[0.16em] text-accent-700 uppercase">
            Handcrafted gold-filled gemstone and pearl bracelets
          </p>
          <h1 className="max-w-[12ch] text-[48px] leading-[0.96] font-extrabold tracking-[-0.035em] lg:text-[72px]">
            Wear your story.
          </h1>
          <p className="max-w-[42ch] text-[16px] leading-[1.5] md:text-[18px]">
            Ocean-inspired jewelry, handcrafted with genuine gemstones, freshwater pearls, and 14k
            gold-filled details designed to carry meaning.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button href="#shop">Shop bracelets</Button>
            {TIDE_LIVE && (
              <Button href="/collections/tide" variant="secondary">
                Explore Tide
              </Button>
            )}
          </div>
        </div>
        <div className="rule-t relative h-[240px] overflow-hidden bg-surface md:h-auto md:min-h-[420px] md:border-t-0 md:rule-l">
          <Image
            src="/site/homepage-bracelets.png"
            alt="Gold-filled gemstone bracelets arranged on stone beside Born From Water packaging"
            fill
            preload
            sizes="(max-width: 768px) 100vw, 50vw"
            className="object-cover object-top"
          />
        </div>
      </section>

      <div id="shop" className="scroll-mt-6">
        <ProductGrid products={homeProducts} filterable={TIDE_LIVE} heading="Find your everyday piece"
          showFullImages />
      </div>

      {/* Collection split */}
      <section className="rule-b grid grid-cols-1 md:grid-cols-2">
        <Link
          href="/collections/signature"
          className="flex flex-col gap-2 px-6 py-10 transition-colors hover:bg-surface md:px-12 md:rule-r"
        >
          <p className="text-[12px] tracking-[0.16em] text-mid uppercase">
            Collection 01 · {signatureCount} pieces
          </p>
          <h2 className="text-[34px] font-extrabold tracking-[-0.02em]">
            Signature
          </h2>
          <p className="max-w-[46ch] text-[15px] text-mid">
            The founding line. Gemstones on 14k
            gold-filled, chosen for meaning as much as colour.
          </p>
        </Link>

        {TIDE_LIVE ? (
          <Link
            href="/collections/tide"
            className="flex flex-col gap-2 bg-accent-100 px-6 py-10 transition-colors hover:bg-[#f7e2d6] md:px-12"
          >
            <p className="text-[12px] tracking-[0.16em] text-accent-700 uppercase">
              Collection 02 · New
            </p>
            <h2 className="text-[34px] font-extrabold tracking-[-0.02em]">
              Tide
            </h2>
            <p className="max-w-[46ch] text-[15px] text-mid">
              Gemstones and freshwater pearls drawn from the movement and
              colour of the sea.
            </p>
          </Link>
        ) : (
          <div className="flex flex-col gap-2 bg-accent-100 px-6 py-10 md:px-12">
            <p className="text-[12px] tracking-[0.16em] text-accent-700 uppercase">
              Collection 02 · Coming soon
            </p>
            <h2 className="text-[34px] font-extrabold tracking-[-0.02em]">
              Tide
            </h2>
            <p className="max-w-[46ch] text-[15px] text-mid">
              Drawn from the movement of water — high tide, low tide, and the
              line the sea leaves behind.
            </p>
          </div>
        )}
      </section>

      <div className="rule-b flex flex-wrap gap-x-12 gap-y-5 px-6 py-7 md:px-12">
        {stats.map((stat) => (
          <div key={stat.label}>
            <p className="text-[22px] font-extrabold">{stat.n}</p>
            <p className="mt-1 text-[11px] tracking-[0.12em] text-mid uppercase">{stat.label}</p>
          </div>
        ))}
      </div>

      {/* Care strip */}
      <section className="rule-b grid grid-cols-1 md:grid-cols-3">
        {care.map((c, i) => (
          <div
            key={c.kicker}
            className={`flex flex-col gap-2.5 px-6 py-11 md:px-12 ${
              i > 0 ? "rule-t md:border-t-0 md:rule-l" : ""
            }`}
          >
            <p className="text-[13px] font-extrabold tracking-[0.12em] text-accent-700 uppercase">
              {c.kicker}
            </p>
            <h3 className="text-[21px] font-extrabold">{c.h}</h3>
            <p className="text-[15px] text-mid">{c.p}</p>
          </div>
        ))}
      </section>

      <section className="rule-b grid grid-cols-1 gap-12 px-6 py-17 md:grid-cols-[1fr_2fr] md:px-12">
        <div>
          <p className="text-[12px] tracking-[0.16em] text-mid uppercase">
            Customer stories
          </p>
          <h2 className="mt-4 max-w-[16ch] text-[32px] leading-[1.1] font-extrabold tracking-[-0.02em] md:text-[40px]">
            Kind words from our customers
          </h2>
        </div>
        <div className="grid gap-10 lg:grid-cols-2 lg:gap-12">
          {reviews.map((review) => (
            <figure key={review.date} className="flex flex-col gap-5">
              <blockquote className="text-[22px] leading-[1.3] font-bold tracking-[-0.02em] md:text-[26px]">
                &ldquo;{review.quote}&rdquo;
              </blockquote>
              <figcaption className="text-[12px] tracking-[0.12em] text-mid uppercase">
                Customer review · {review.date}
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="rule-b grid grid-cols-1 md:grid-cols-2" aria-labelledby="out-in-the-world-title">
        <div className="flex flex-col justify-center px-6 py-12 md:px-12 md:py-16 md:rule-r">
          <p className="text-[12px] font-extrabold tracking-[0.16em] text-accent-700 uppercase">
            ♡ Out in the World
          </p>
          <h2 id="out-in-the-world-title" className="mt-5 max-w-[19ch] text-[34px] leading-[1.08] font-extrabold tracking-[-0.025em] md:text-[48px]">
            A little piece of Born From Water, out in the world.
          </h2>
          <p className="mt-6 max-w-[42ch] text-[17px] leading-[1.65] text-mid italic">
            From our hands to yours. A glimpse of Born From Water in everyday moments.
          </p>
        </div>
        <figure className="flex flex-col items-center px-6 py-10 md:px-12 md:py-14">
          <Link href="/shop/amethyst-tide" className="block w-full max-w-[440px]">
            <Image
              src="/site/out-in-the-world-amethyst-tide.jpg"
              alt="Amethyst Tide bracelet with a freshwater pearl and purple gemstones worn on a wrist"
              width={1200}
              height={1600}
              sizes="(max-width: 768px) 100vw, 440px"
              className="h-auto w-full"
            />
          </Link>
          <figcaption className="mt-4 flex w-full max-w-[440px] flex-wrap items-center justify-between gap-3 text-[12px] font-extrabold tracking-[0.1em] uppercase">
            <span>01 / Amethyst Tide bracelet</span>
            <Link href="/shop/amethyst-tide" className="text-accent-700 hover:underline">
              View the piece →
            </Link>
          </figcaption>
        </figure>
      </section>

      <section className="rule-b grid grid-cols-1 md:grid-cols-[1fr_1.1fr]">
        <div className="relative w-full min-w-0 md:rule-r">
          <div className="relative min-h-[500px] w-full overflow-hidden md:sticky md:top-0 md:h-[760px] md:min-h-0">
            <Image
              src="/site/story-bracelets.png"
              alt="Born From Water gemstone bracelets arranged on coral rock beside the ocean"
              fill
              sizes="(max-width: 768px) 100vw, 45vw"
              className="object-cover"
            />
          </div>
        </div>

        <div className="flex flex-col items-start gap-5 px-6 py-14 md:px-12 md:py-16">
          <p className="text-[12px] tracking-[0.16em] text-accent-700 uppercase">
            The story
          </p>
          <h2 className="max-w-[20ch] text-[32px] font-extrabold tracking-[-0.025em] md:text-[42px]">
            Born from water. Shaped by nature. Made to be worn.
          </h2>

          <p className="max-w-[56ch] text-[18px] leading-[1.6]">
            Born From Water is a collection inspired by the quiet power of the
            ocean — its movement, its textures, and the way it shapes everything
            it touches.
          </p>
          <p className="max-w-[56ch] text-[16px] leading-[1.65] text-mid">
            The concept began with a simple idea: to create pieces that feel as
            though they have been discovered rather than designed. Forms that
            carry the irregularity of shells, stones, coral and surfaces
            softened by water; organic shapes that resist perfect symmetry and
            celebrate the beauty of what feels natural and unexpected.
          </p>
          <p className="max-w-[56ch] text-[16px] leading-[1.65] text-mid">
            Water is both the beginning and the thread that connects the
            collection. It represents movement, transformation and renewal.
            Nothing in water remains completely still. Edges soften, surfaces
            change, and forms evolve over time. Born From Water translates that
            feeling into pieces that are tactile, sculptural and deeply
            connected to the natural world.
          </p>
          <p className="max-w-[56ch] text-[16px] leading-[1.65] text-mid">
            At the heart of the brand is a belief in{" "}
            <strong className="font-extrabold text-ink">
              beauty with individuality
            </strong>
            . Each piece is designed to have presence without perfection —
            something personal, expressive and a little different from
            everything around it.
          </p>

          <p className="rule-t mt-2 max-w-[44ch] pt-6 text-[22px] leading-[1.35] font-extrabold tracking-[-0.02em] md:text-[26px]">
            Born From Water is more than a collection. It is a return to
            something elemental — a reminder that the most beautiful forms are
            often the ones nature creates on its own.
          </p>

          <Button href="/about" variant="secondary">
            More about the brand
          </Button>
        </div>
      </section>

      {/* Closing banner */}
      <section className="horizon-closing flex flex-col items-start gap-7 px-6 py-16 text-sand md:px-12 md:py-22">
        <h2 className="max-w-[16ch] text-[40px] leading-[0.95] font-extrabold tracking-[-0.035em] md:text-[84px]">
          A gentle reminder of strength, balance and new beginnings.
        </h2>
        <Button href="#shop">Shop every piece →</Button>
      </section>
    </>
  );
}
