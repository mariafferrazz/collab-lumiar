import Link from "next/link";
import type { ReactNode } from "react";
import { AdminPageHeader, AdminStatusBadge } from "@/components/admin/admin-ui";

import { CatalogImage } from "@/components/catalog/catalog-image";
import { ProductPurchaseControls } from "@/components/commerce/product-purchase-controls";
import { ProductGrid } from "@/components/product/product-grid";
import {
  ProductVariationSelection,
  SelectedVariationGallery,
} from "@/components/product/product-variation-selection";
import { ShippingQuoteCalculator } from "@/components/shipping/shipping-quote-calculator";
import { ExpandableContent } from "@/components/ui/expandable-content";
import { deliveryContact } from "@/data/delivery-contact";
import { institutionalPages } from "@/data/institutional-navigation";
import { formatPrice } from "@/lib/format";
import type {
  AdminProductPreview,
  PublicProductDetail,
  PublicProductListing,
} from "@/types/public-catalog";

type ProductDetailViewProps = {
  product: PublicProductListing<PublicProductDetail> | AdminProductPreview;
  relatedProducts?: PublicProductListing[];
  preview?: boolean;
  previewActions?: ReactNode;
  initialVariationId?: string;
};

function readableCharacteristic(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  return null;
}

export function ProductDetailView({
  product,
  relatedProducts = [],
  preview = false,
  previewActions,
  initialVariationId,
}: ProductDetailViewProps) {
  const images = product.images.length ? product.images : [product.image];
  const characteristics = Object.entries(product.characteristics)
    .map(([label, value]) => [label, readableCharacteristic(value)] as const)
    .filter((entry): entry is readonly [string, string] => entry[1] !== null);
  const isDemo = product.source === "demo";
  const linkedVariation = product.variations.find(
    ({ id, isDefault, priceInCents }) =>
      (id === initialVariationId || (product.simpleProduct && isDefault)) &&
      priceInCents !== null,
  );
  const priceInCents = linkedVariation?.priceInCents ?? product.priceInCents;
  const availableQuantity =
    linkedVariation?.availableQuantity ?? product.availableQuantity ?? 0;
  const previewProduct = preview ? (product as AdminProductPreview) : null;
  const presentation = product.presentation;
  const showCarousel = preview
    ? images.length > 1 && presentation?.gallery === "carousel"
    : images.length > 1 || (!isDemo && Boolean(images[0]?.src));
  const hasPrice = product.priceInCents !== null;
  const canPurchase =
    hasPrice &&
    (isDemo ||
      product.variations.some(
        ({ priceInCents, availableQuantity }) =>
          priceInCents !== null && availableQuantity > 0,
      ));
  const pendingPrice = previewProduct
    ? "Preço pendente de validação"
    : "Preço a definir";

  const Layout = preview ? "div" : "main";
  const ProductTitle = preview ? "h2" : "h1";

  return (
    <Layout id={preview ? undefined : "conteudo"}>
      <div
        className={
          preview ? "page-shell py-4 sm:py-6" : "page-shell py-10 sm:py-16"
        }
      >
        {previewProduct ? (
          <section className="mb-5 grid gap-3">
            <AdminPageHeader
              title="Prévia privada"
              action={previewActions}
              meta={
                <AdminStatusBadge status={previewProduct.publicationStatus} />
              }
            />
            <p className="text-sm leading-6 text-muted">
              Somente leitura. Esta prévia é restrita ao ADMIN e fica fora da
              busca pública.
            </p>
            {previewProduct.publicationBlockers.length ? (
              <div className="mt-4 rounded-xl border border-error/20 bg-error/5 p-4">
                <strong className="text-sm text-error">
                  Pendências que bloqueiam a publicação
                </strong>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink/70">
                  {previewProduct.publicationBlockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="mt-4 text-sm font-bold text-success">
                Os requisitos técnicos de publicação estão completos.
              </p>
            )}
          </section>
        ) : null}

        <nav aria-label="Navegação estrutural" className="text-xs text-ink/55">
          <Link className="hover:text-brand" href="/produtos">
            Produtos
          </Link>
          <span aria-hidden="true" className="px-2">
            /
          </span>
          <span>{product.name}</span>
        </nav>

        <ProductVariationSelection
          initialVariationId={linkedVariation?.id}
          key={linkedVariation?.id ?? product.id}
          variations={product.variations}
        >
          <div className="mt-7 grid gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
            <div className="min-w-0 self-start" id="product-detail-media">
              <SelectedVariationGallery
                carousel={showCarousel}
                images={images}
                variations={product.simpleProduct ? [] : product.variations}
              >
                <section
                  aria-label="Galeria do produto"
                  className="grid gap-3 sm:grid-cols-2"
                >
                  {images.map((image, index) => (
                    <div
                      key={`${image.src ?? "imagem-persistida"}-${image.alt}`}
                      className={`relative overflow-hidden rounded-[1.6rem] bg-sand ${
                        index === 0
                          ? "aspect-[4/5] sm:row-span-2"
                          : "aspect-square"
                      }`}
                    >
                      <CatalogImage
                        image={image}
                        eager={index === 0}
                        sizes={
                          index === 0
                            ? "(max-width: 1024px) 92vw, 40vw"
                            : "(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 20vw"
                        }
                      />
                    </div>
                  ))}
                </section>
              </SelectedVariationGallery>
            </div>

            <section
              aria-labelledby="product-title"
              className="flex min-w-0 flex-col lg:sticky lg:top-28 lg:self-start"
            >
              {!preview && <p className="eyebrow">Peça autoral</p>}
              <ProductTitle
                id="product-title"
                className="mt-4 font-display text-5xl leading-[0.94] tracking-[-0.045em] text-ink sm:text-6xl"
              >
                {product.name}
              </ProductTitle>
              <Link
                className="mt-4 inline-block self-start text-sm font-bold text-brand hover:underline"
                href={`/artistas/${product.artist.pathSegment}`}
              >
                por {product.artist.name}
                {product.artist.brandName &&
                product.artist.brandName !== product.artist.name
                  ? ` · ${product.artist.brandName}`
                  : null}
              </Link>
              <p className="mt-7 text-2xl font-bold text-ink">
                {priceInCents === null
                  ? pendingPrice
                  : formatPrice(priceInCents)}
              </p>
              {hasPrice && !isDemo && product.availableQuantity !== null && (
                <p className="mt-3 text-sm font-bold text-brand">
                  {availableQuantity > 0
                    ? `Disponível · ${availableQuantity} em estoque`
                    : "Esgotado"}
                </p>
              )}

              {product.categories.length ? (
                <div className="mt-5 flex flex-wrap gap-2">
                  {product.categories.map((category) => (
                    <Link
                      className="rounded-full border border-brand/15 px-3 py-1 text-xs font-bold text-brand hover:bg-brand hover:text-cream"
                      href={`/categorias/${category.slug}`}
                      key={category.id}
                    >
                      {category.name}
                    </Link>
                  ))}
                </div>
              ) : null}

              {(!product.simpleProduct && product.variations.length > 1) ||
              (!preview && canPurchase) ? (
                <ProductPurchaseControls
                  productId={product.id}
                  productName={product.name}
                  storefrontOnly={preview || !canPurchase}
                  simpleProduct={product.simpleProduct}
                  variations={product.variations}
                />
              ) : null}
              {!preview && !canPurchase && !isDemo && (
                <Link
                  className="button-secondary mt-8 self-start"
                  href={
                    deliveryContact?.whatsapp.href ??
                    institutionalPages.support.href
                  }
                >
                  Consultar sobre a peça
                </Link>
              )}

              <ExpandableContent
                className="mt-6"
                mediaId="product-detail-media"
              >
                <p className="whitespace-pre-line text-base leading-8 text-ink/70">
                  {product.description || "Descrição ainda não preenchida."}
                </p>
              </ExpandableContent>

              {(canPurchase || preview || isDemo) && (
                <div className="mt-8 rounded-2xl bg-sand/60 p-5">
                  <h2 className="font-bold text-ink">Frete separado</h2>
                  <p className="mt-2 text-xs leading-5 text-ink/55">
                    {product.logistics
                      ? `Embalagem cadastrada: ${product.logistics.packageWeightGrams} g, ${product.logistics.packageHeightCm} × ${product.logistics.packageWidthCm} × ${product.logistics.packageLengthCm} cm.`
                      : "Perfil logístico ainda não disponível. Nenhuma cotação é realizada nesta etapa."}
                  </p>
                  {previewProduct && presentation && (
                    <>
                      <p className="mt-2 text-xs text-ink/65">
                        CEP de origem: {presentation.shippingOriginPostalCode}.
                      </p>
                      <ShippingQuoteCalculator
                        compact
                        items={[]}
                        unavailableReason="A cotação fica indisponível na prévia. Para liberar o frete, cadastre o preço, o estoque e os dados da embalagem."
                      />
                    </>
                  )}
                </div>
              )}
            </section>
          </div>
        </ProductVariationSelection>

        <section className="mt-16 grid gap-8 border-t border-ink/15 pt-10 lg:grid-cols-2">
          <div>
            <p className="eyebrow">Detalhes da peça</p>
            <h2 className="mt-3 font-display text-4xl text-ink">
              Materiais & características
            </h2>
            <ul className="mt-6 grid gap-3 text-sm text-ink/70">
              {[product.material, product.productionTechnique]
                .filter(Boolean)
                .map((value) => (
                  <li
                    key={value}
                    className="flex gap-3 border-b border-ink/10 pb-3"
                  >
                    <span aria-hidden="true" className="text-brand">
                      ●
                    </span>
                    {value}
                  </li>
                ))}
              {characteristics.map(([label, value]) => (
                <li
                  key={label}
                  className="flex gap-3 border-b border-ink/10 pb-3"
                >
                  <span aria-hidden="true" className="text-brand">
                    ●
                  </span>
                  <span>
                    <strong>{label}:</strong> {value}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-[1.6rem] border border-ink/10 p-6">
            <p className="eyebrow">Transparência</p>
            <h2 className="mt-3 font-display text-4xl text-ink">
              Informações da vitrine
            </h2>
            <p className="mt-5 text-sm leading-7 text-ink/60">
              O preço exibido é somente o valor final validado da mercadoria.
              Custos, participações comerciais, taxas, tributos e auditoria
              permanecem restritos ao servidor e ao painel autorizado.
            </p>
          </div>
        </section>

        {relatedProducts.length > 0 && !preview ? (
          <section className="mt-20 border-t border-ink/15 pt-12">
            <p className="eyebrow">Do mesmo ateliê</p>
            <h2 className="mb-8 mt-3 font-display text-4xl text-ink">
              Outras criações de {product.artist.name}
            </h2>
            <ProductGrid products={relatedProducts} />
          </section>
        ) : null}
      </div>
    </Layout>
  );
}
