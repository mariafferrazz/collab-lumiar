import { EB_Garamond } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { ArtistCard } from "@/components/artist/artist-card";
import { CatalogCategories } from "@/components/catalog/catalog-categories";
import { HomeCarousel } from "@/components/catalog/home-carousel";
import {
  InstagramPreview,
  InstagramPreviewLoading,
} from "@/components/instagram-preview";
import { HeroVideo } from "@/components/layout/hero-video";
import { ProductCard } from "@/components/product/product-card";
import { StructuredData } from "@/components/seo/structured-data";
import { ArrowRightIcon } from "@/components/ui/icons";
import { SectionHeading } from "@/components/ui/section-heading";
import { balanceProductOrder } from "@/lib/catalog/balanced-order";
import { shuffle } from "@/lib/catalog/shuffle";
import { isDemoShowcase } from "@/lib/demo-showcase";
import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  homeStructuredData,
  isPublicProduction,
  publicPageMetadata,
} from "@/lib/seo/site";
import { publicCatalog } from "@/lib/server/catalog";

const heroTitleFont = EB_Garamond({
  subsets: ["latin"],
  weight: "500",
  style: ["normal", "italic"],
  display: "swap",
});

export const metadata = {
  ...publicPageMetadata({
    path: "/",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
  }),
  title: { absolute: HOME_TITLE },
};

export default function Home() {
  return (
    <main id="conteudo" className="peer/home">
      {isPublicProduction() && <StructuredData value={homeStructuredData} />}
      <section className="page-shell py-4 sm:py-6" aria-labelledby="hero-title">
        <div className="grid overflow-hidden rounded-[2rem] border border-brand/15 bg-surface lg:grid-cols-[0.92fr_1.08fr]">
          <div className="flex flex-col justify-center px-6 py-12 sm:px-12 sm:py-16 lg:min-h-[42rem] lg:px-16">
            <h1
              id="hero-title"
              className={`${heroTitleFont.className} max-w-xl text-balance text-[clamp(2.35rem,5.2vw,5rem)] font-medium leading-[1.04] tracking-[-0.035em] text-ink`}
            >
              <span className="text-brand">“</span>A COLLAB vem do sonho de
              mostrar o{" "}
              <span className="italic text-brand">
                feito à mão com carinho e amor.
              </span>
              <span className="text-brand">”</span>
            </h1>
            <p
              className={`${heroTitleFont.className} mt-5 text-lg italic text-ink/70 sm:text-xl`}
            >
              — Elisa Quadros, idealizadora da loja
            </p>
            <p className="mt-3 text-sm leading-relaxed text-ink/70">
              Loja colaborativa de artesanato e produtos autorais de Lumiar,
              Nova Friburgo e região.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row">
              <Link className="button-primary" href="/produtos">
                Conhecer produtos
                <ArrowRightIcon className="size-4" />
              </Link>
              <Link className="button-secondary" href="/artistas">
                Encontrar artistas
              </Link>
            </div>
          </div>

          <HomeHeroMedia />
        </div>
      </section>

      <Suspense fallback={<HomeCatalogFallback />}>
        <HomeCatalogContent />
      </Suspense>

      <Suspense fallback={<InstagramPreviewLoading />}>
        <InstagramPreview />
      </Suspense>

      <Suspense fallback={null}>
        <HomeCategories />
      </Suspense>
    </main>
  );
}

function HomeHeroMedia() {
  return (
    <div
      className={`relative min-h-[28rem] lg:min-h-[42rem]${isDemoShowcase ? " border-t border-brand/10 lg:border-l lg:border-t-0" : ""}`}
    >
      {isDemoShowcase ? (
        <Image
          src="/images/collab-hero-poster.webp"
          alt=""
          fill
          preload
          sizes="(max-width: 1024px) 96vw, 54vw"
          className="object-cover object-[64%_center]"
        />
      ) : (
        <HeroVideo
          src="/videos/collab-hero.mp4"
          poster="/images/collab-hero-poster.webp"
        />
      )}
    </div>
  );
}

function HomeCatalogFallback() {
  return (
    <section className="bg-surface/70 py-20">
      <div className="page-shell text-sm text-ink/60" role="status">
        Preparando a curadoria do catálogo…
      </div>
    </section>
  );
}

function productGroup(
  product: Awaited<ReturnType<typeof publicCatalog.homeProducts>>[number],
) {
  return {
    artistId: product.artist.id,
    categoryId: product.categories[0]?.id ?? null,
  };
}

async function HomeCatalogContent() {
  await connection();
  const [products, artists] = await Promise.all([
    publicCatalog.homeProducts(),
    publicCatalog.activeArtists(),
  ]);
  const orderedProducts = balanceProductOrder(products, productGroup);

  return (
    <>
      <section
        className="bg-surface/70 py-16 sm:py-24"
        aria-labelledby="produtos-title"
      >
        <div className="page-shell">
          <SectionHeading
            id="produtos-title"
            title="PRODUTOS"
            href="/produtos"
            linkLabel="Ver todo o catálogo"
          />
          {products.length ? (
            <HomeCarousel
              label="Produtos da Home"
              productGroups={orderedProducts.map(productGroup)}
              rotatingImages={products.some(({ images }) => images.length > 1)}
            >
              {orderedProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  homeGallery={product.images}
                />
              ))}
            </HomeCarousel>
          ) : (
            <p className="rounded-2xl border border-dashed border-brand/20 bg-paper p-7 text-sm text-ink/60">
              Ainda não há produtos no catálogo.
            </p>
          )}
        </div>
      </section>

      <section
        className="page-shell py-20 sm:py-28"
        aria-labelledby="artistas-title"
      >
        <SectionHeading
          id="artistas-title"
          title="ARTISTAS"
          href="/artistas"
          linkLabel="Conhecer todos"
        />
        {artists.length ? (
          <HomeCarousel label="Artistas da Home">
            {shuffle(artists).map((artist) => (
              <ArtistCard key={artist.id} artist={artist} />
            ))}
          </HomeCarousel>
        ) : (
          <p className="rounded-2xl border border-dashed border-brand/20 p-7 text-sm text-ink/60">
            Nenhum perfil ativo está disponível neste catálogo.
          </p>
        )}
      </section>
    </>
  );
}

async function HomeCategories() {
  const categories = await publicCatalog.categories();
  return (
    <CatalogCategories
      categories={categories}
      headingId="home-categories"
      limit={6}
    />
  );
}
