import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CatalogImage } from "@/components/catalog/catalog-image";
import { HeroVideo } from "@/components/layout/hero-video";
import { ProductGrid } from "@/components/product/product-grid";
import { ExpandableContent } from "@/components/ui/expandable-content";
import { ArrowRightIcon, InstagramIcon } from "@/components/ui/icons";
import { artists as demoArtists } from "@/data/catalog";
import { catalogSeoPath, noIndex, publicPageMetadata } from "@/lib/seo/site";
import { publicCatalog } from "@/lib/server/catalog";

type ArtistPageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return demoArtists.map((artist) => ({ slug: artist.slug }));
}

export async function generateMetadata({
  params,
}: ArtistPageProps): Promise<Metadata> {
  const { slug } = await params;
  const artist = await publicCatalog.artistBySegment(slug);
  if (!artist) return { title: "Artista não encontrado", robots: noIndex };
  return publicPageMetadata({
    path: catalogSeoPath("artistas", artist.pathSegment),
    title: artist.name,
    description: artist.biography.slice(0, 160),
    image: artist.image,
  });
}

export default function ArtistProfilePage({ params }: ArtistPageProps) {
  return (
    <Suspense fallback={<ArtistProfileFallback />}>
      <ArtistProfileContent params={params} />
    </Suspense>
  );
}

function ArtistProfileFallback() {
  return (
    <main id="conteudo">
      <div
        className="page-shell flex min-h-[32rem] items-center justify-center py-16 text-sm text-ink/60"
        role="status"
      >
        Preparando perfil do artista…
      </div>
    </main>
  );
}

async function ArtistProfileContent({ params }: ArtistPageProps) {
  const { slug } = await params;
  const artist = await publicCatalog.artistBySegment(slug);
  if (!artist) notFound();
  const products = await publicCatalog.listProducts(artist.id);
  const instagramLinks = [
    {
      href: artist.instagramUrl,
      label: artist.brandInstagramUrl
        ? "Instagram da artista"
        : "Instagram profissional",
    },
    { href: artist.brandInstagramUrl, label: "Instagram da marca" },
  ].filter((link) => link.href);

  return (
    <main id="conteudo">
      <div className="page-shell py-10 sm:py-16">
        <nav aria-label="Navegação estrutural" className="text-xs text-ink/55">
          <Link className="hover:text-brand" href="/artistas">
            Artistas
          </Link>
          <span aria-hidden="true" className="px-2">
            /
          </span>
          <span>{artist.name}</span>
        </nav>

        <section className="mt-7 grid overflow-hidden rounded-[2rem] border border-brand/12 bg-surface lg:grid-cols-[0.9fr_1.1fr]">
          <div
            id="artist-profile-media"
            className={
              artist.presentationVideo
                ? "relative min-h-[32rem] lg:min-h-[45rem] lg:self-start"
                : "relative grid aspect-[4/5] max-h-[36rem] bg-sand p-4 sm:p-6 lg:max-h-[45rem] lg:min-h-[32rem] lg:self-start lg:p-8"
            }
          >
            {artist.presentationVideo ? (
              <HeroVideo
                {...artist.presentationVideo}
                label={`Vídeo de apresentação de ${artist.name}`}
                objectPosition="center 30%"
              />
            ) : (
              <div className="relative">
                <CatalogImage
                  className="object-contain"
                  image={{ ...artist.image, position: "center" }}
                  eager
                  sizes="(max-width: 1024px) 92vw, 44vw"
                />
              </div>
            )}
            <span
              className={`pointer-events-none absolute left-4 rounded-full bg-brand px-4 py-2 text-[0.65rem] font-bold uppercase tracking-[0.13em] text-cream ${artist.presentationVideo ? "top-4" : "bottom-4"}`}
            >
              Artista ativo
            </span>
          </div>

          <div className="flex min-w-0 flex-col justify-center p-7 sm:p-12 lg:p-16">
            <p className="eyebrow">Artista COLLAB</p>
            <h1 className="mt-4 font-display text-6xl leading-[0.87] tracking-[-0.055em] text-ink sm:text-8xl">
              {artist.name}
            </h1>
            {artist.brandName && (
              <p className="mt-6 font-display text-3xl italic text-brand">
                {artist.brandName}
              </p>
            )}
            {instagramLinks.length ? (
              <div className="mt-8 flex flex-wrap gap-3">
                {instagramLinks.map(({ href, label }) => (
                  <a
                    className="inline-flex w-fit items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-xs font-bold text-ink/70 hover:border-brand hover:text-brand"
                    href={href ?? undefined}
                    key={label}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <InstagramIcon className="size-4" />
                    {label}
                  </a>
                ))}
              </div>
            ) : null}
            <ExpandableContent className="mt-8" mediaId="artist-profile-media">
              <div className="space-y-5 whitespace-pre-line text-xl leading-9 text-ink/75">
                {artist.biography
                  .split(/\r?\n(?:[ \t]*\r?\n)+/u)
                  .map((paragraph, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: Parágrafos estáticos na ordem da biografia.
                    <p key={index}>{paragraph}</p>
                  ))}
              </div>
            </ExpandableContent>
          </div>
        </section>

        <section className="py-16 sm:py-24" aria-labelledby="artist-products">
          <div className="mb-9 flex flex-col justify-between gap-4 border-b border-ink/15 pb-6 sm:flex-row sm:items-end">
            <div>
              <p className="eyebrow">Criações relacionadas</p>
              <h2
                id="artist-products"
                className="mt-3 font-display text-4xl text-ink sm:text-5xl"
              >
                Produtos de {artist.name}
              </h2>
            </div>
            <Link className="text-link" href="/produtos">
              Ver catálogo completo
              <ArrowRightIcon className="size-4" />
            </Link>
          </div>
          {products.length ? (
            <ProductGrid products={products} />
          ) : (
            <p className="rounded-2xl border border-dashed border-brand/20 p-6 text-sm text-ink/60">
              Este artista ainda não tem produtos no catálogo.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
