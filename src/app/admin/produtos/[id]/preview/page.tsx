import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { CatalogImage } from "@/components/catalog/catalog-image";
import { ProductDetailView } from "@/components/product/product-detail-view";
import { isUuid } from "@/lib/admin/validation";
import {
  previewCatalogReview,
  readCatalogReview,
} from "@/lib/server/admin/catalog-review";
import { requireAdminSession } from "@/lib/server/auth-session";
import { adminCatalogPreview } from "@/lib/server/catalog";
import { listAdminProductMedia } from "@/lib/server/media/repository";

export const instant = false;

export const metadata: Metadata = {
  title: "Prévia privada do produto — Administração",
  robots: { index: false, follow: false, nocache: true },
};

export default async function ProductPreviewPage({
  params,
  searchParams,
}: PageProps<"/admin/produtos/[id]/preview">) {
  await connection();
  await requireAdminSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [product, review, media, query] = await Promise.all([
    adminCatalogPreview.byId(id),
    readCatalogReview(id),
    listAdminProductMedia(id),
    searchParams,
  ]);
  if (!product) notFound();
  const useReference = !!review && query.referencia === "local";
  const presentation = useReference
    ? previewCatalogReview(product, review, media.items)
    : product;

  return (
    <div className="grid gap-5">
      <div>
        <Link className="text-link" href={`/admin/produtos/${id}`}>
          ← Voltar aos detalhes administrativos
        </Link>
      </div>
      {review && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted">
            {useReference
              ? "Referência integral do localhost"
              : "Prévia do cadastro atual"}
          </span>
          <Link
            className="button-secondary"
            href={`/admin/produtos/${id}/preview${useReference ? "" : "?referencia=local"}`}
          >
            {useReference ? "Ver cadastro atual" : "Ver referência completa"}
          </Link>
        </div>
      )}
      <div className="overflow-hidden rounded-[1.75rem] border border-brand/15 bg-background">
        <ProductDetailView product={presentation} preview />
      </div>
      {useReference && (
        <section className="grid gap-4 rounded-[1.5rem] border border-brand/12 bg-surface p-5">
          <h2 className="font-display text-3xl text-brand">
            Todas as fotos da referência
          </h2>
          <ul className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {review.images
              .toSorted((a, b) => a.order - b.order)
              .map((image) => {
                const stored = media.items.find(
                  (item) => item.imageId === image.id,
                );
                return (
                  <li
                    key={image.id}
                    className="grid gap-2 rounded-xl border border-border p-2"
                  >
                    {stored ? (
                      <a
                        className="text-link"
                        target="_blank"
                        rel="noreferrer"
                        href={`/media/admin/${stored.assetId}/gallery`}
                      >
                        <div className="relative aspect-square rounded-lg bg-sand">
                          <CatalogImage
                            image={{
                              src: `/media/admin/${stored.assetId}/gallery`,
                              alt: image.alt,
                            }}
                            className="object-contain"
                            sizes="(max-width: 640px) 50vw, 25vw"
                          />
                        </div>
                        <span className="mt-2 block text-sm">{image.alt}</span>
                      </a>
                    ) : (
                      <span className="text-sm">
                        {image.alt} · arquivo indisponível
                      </span>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      )}
    </div>
  );
}
