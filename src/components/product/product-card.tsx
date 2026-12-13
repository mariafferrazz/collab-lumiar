import Link from "next/link";

import { CatalogImage } from "@/components/catalog/catalog-image";
import {
  FavoriteButton,
  ProductCardCartButton,
} from "@/components/commerce/product-commerce-actions";
import { HomeProductGallery } from "@/components/product/home-product-gallery";
import { deliveryContact } from "@/data/delivery-contact";
import { institutionalPages } from "@/data/institutional-navigation";
import { formatPrice } from "@/lib/format";
import type {
  PublicCatalogImage,
  PublicProductListing,
} from "@/types/public-catalog";

type ProductCardProps = {
  product: PublicProductListing;
  eager?: boolean;
  homeGallery?: PublicCatalogImage[];
};

export function ProductCard({
  product,
  eager = false,
  homeGallery,
}: ProductCardProps) {
  const category = product.categories[0];
  const hasPrice = product.priceInCents !== null;
  const canAddToCart =
    hasPrice && (product.defaultVariation?.availableQuantity ?? 0) > 0;
  const productHref = `/produtos/${product.slug}`;

  return (
    <article className="product-card group rounded-[1.5rem] border border-brand/10 bg-surface p-2 pb-5">
      <div className="relative aspect-[4/5] overflow-hidden rounded-[1.05rem] bg-sand">
        <Link className="absolute inset-0" href={productHref}>
          {homeGallery?.length ? (
            <HomeProductGallery images={homeGallery} productId={product.id} />
          ) : (
            <CatalogImage
              image={product.image}
              eager={eager}
              sizes="(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 25vw"
              className="object-cover transition duration-500 group-hover:scale-[1.025]"
            />
          )}
        </Link>
        <span className="absolute left-3 top-3 rounded-full bg-surface/90 px-3 py-1 text-[0.65rem] font-bold uppercase tracking-[0.12em] text-brand backdrop-blur">
          {category?.name ?? "COLLAB"}
        </span>
        {hasPrice && (
          <FavoriteButton
            productId={product.id}
            productName={product.name}
            className="absolute right-3 top-3 grid size-10 place-items-center rounded-full bg-surface/90 text-brand backdrop-blur hover:bg-brand hover:text-cream disabled:opacity-50"
          />
        )}
      </div>

      <div className="px-2 pt-4">
        <Link
          className="text-xs font-bold uppercase tracking-[0.13em] text-brand hover:underline"
          href={`/artistas/${product.artist.pathSegment}`}
        >
          {product.artist.name}
          {product.artist.brandName &&
          product.artist.brandName !== product.artist.name
            ? ` · ${product.artist.brandName}`
            : null}
        </Link>
        <div className="mt-1 flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-2xl leading-tight text-ink">
              <Link className="hover:text-brand" href={productHref}>
                {product.name}
              </Link>
            </h3>
            <p className="mt-2 text-sm leading-6 text-ink/60">
              {product.shortDescription}
            </p>
          </div>
          {canAddToCart && (
            <ProductCardCartButton
              productId={product.id}
              productName={product.name}
              productSlug={product.slug}
              defaultVariation={product.defaultVariation}
            />
          )}
        </div>
        <p className="mt-3 text-base font-bold text-brand">
          {product.priceInCents === null
            ? "Preço a definir"
            : formatPrice(product.priceInCents)}
        </p>
        {product.source !== "demo" && product.availableQuantity !== null && (
          <p className="mt-1 text-xs text-ink/50">
            {product.availableQuantity > 0
              ? `${product.availableQuantity} em estoque`
              : "Esgotado"}
          </p>
        )}
        {product.source !== "demo" && !canAddToCart && (
          <Link
            className="text-link mt-2 inline-block text-sm"
            href={
              deliveryContact?.whatsapp.href ?? institutionalPages.support.href
            }
          >
            Consultar sobre a peça
          </Link>
        )}
      </div>
    </article>
  );
}
