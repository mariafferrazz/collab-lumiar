import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";

import { ProductDetailView } from "@/components/product/product-detail-view";
import { StructuredData } from "@/components/seo/structured-data";
import { products as demoProducts } from "@/data/catalog";
import {
  catalogSeoPath,
  isPublicProduction,
  noIndex,
  productStructuredData,
  publicPageMetadata,
} from "@/lib/seo/site";
import { publicCatalog } from "@/lib/server/catalog";

const readProduct = cache(publicCatalog.productBySlug);

type ProductPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ variacao?: string | string[] }>;
};

export function generateStaticParams() {
  return demoProducts.map((product) => ({ slug: product.slug }));
}

export async function generateMetadata({
  params,
}: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await readProduct(slug);
  if (!product) return { title: "Produto não encontrado", robots: noIndex };
  return publicPageMetadata({
    path: catalogSeoPath("produtos", product.slug),
    title: product.name,
    description: product.shortDescription,
    image: product.image,
  });
}

export default function ProductDetailPage({
  params,
  searchParams,
}: ProductPageProps) {
  return (
    <Suspense fallback={<ProductDetailFallback />}>
      <ProductDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function ProductDetailFallback() {
  return (
    <main id="conteudo">
      <div
        className="page-shell flex min-h-[32rem] items-center justify-center py-16 text-sm text-ink/60"
        role="status"
      >
        Preparando detalhes do produto…
      </div>
    </main>
  );
}

async function ProductDetailContent({
  params,
  searchParams,
}: ProductPageProps) {
  const [{ slug }, { variacao }] = await Promise.all([params, searchParams]);
  const product = await readProduct(slug);
  if (!product) notFound();

  const related = await publicCatalog.searchProducts({
    query: "",
    category: null,
    artist: product.artist.id,
    availability: "all",
    sort: "newest",
    page: 1,
    pageSize: 4,
  });
  const relatedProducts = related.rows
    .filter((candidate) => candidate.slug !== product.slug)
    .slice(0, 3);

  return (
    <>
      {isPublicProduction() && product.source !== "demo" && (
        <StructuredData value={productStructuredData(product)} />
      )}
      <ProductDetailView
        product={product}
        relatedProducts={relatedProducts}
        initialVariationId={
          product.source !== "demo" && typeof variacao === "string"
            ? variacao
            : undefined
        }
      />
    </>
  );
}
