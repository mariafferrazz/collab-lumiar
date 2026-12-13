import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { updateProductAction } from "@/app/admin/actions";
import { AdminBreadcrumbs, AdminPageHeader } from "@/components/admin/admin-ui";
import { ProductForm } from "@/components/admin/product-form";
import { isUuid } from "@/lib/admin/validation";
import {
  productAttributes,
  productOptionsSnapshot,
  readSimpleProductMode,
} from "@/lib/catalog/product-mode";
import { adminCatalog } from "@/lib/server/admin/catalog";
import { readCatalogReview } from "@/lib/server/admin/catalog-review";
import { requireAdminSession } from "@/lib/server/auth-session";
import { financialService } from "@/lib/server/financial/service";

export const instant = false;

export const metadata: Metadata = { title: "Editar produto — Administração" };

export default async function EditProductPage({
  params,
  searchParams,
}: PageProps<"/admin/produtos/[id]/editar">) {
  await requireAdminSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [
    detail,
    artists,
    categories,
    policies,
    financialPricing,
    review,
    query,
  ] = await Promise.all([
    adminCatalog.product(id),
    adminCatalog.artistOptions(),
    adminCatalog.categoryOptions(),
    financialService.policies(),
    financialService.productPricing(id),
    readCatalogReview(id),
    searchParams,
  ]);
  if (!detail) notFound();
  const reference =
    query.referencia === "local" && review
      ? {
          ...review,
          characteristics: productAttributes(review.characteristics),
        }
      : null;
  const availableOptions = detail.variations.filter(({ isActive }) => isActive);
  const preferred =
    availableOptions.find(({ isDefault }) => isDefault) ??
    availableOptions.toSorted(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    )[0];
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Produtos", href: "/admin/produtos" },
          { label: detail.product.name, href: `/admin/produtos/${id}` },
          { label: "Editar" },
        ]}
      />
      <AdminPageHeader title="Editar produto" />
      {review && (
        <div className="grid gap-2 rounded-xl border border-border p-4">
          <p className="text-sm text-muted">
            {reference
              ? "Revise os dados da referência antes de salvar."
              : "Referência do catálogo disponível."}
          </p>
          <Link
            className="text-link justify-self-start"
            href={`/admin/produtos/${id}/editar${reference ? "" : "?referencia=local"}`}
          >
            {reference
              ? "Voltar aos dados atuais"
              : "Carregar dados da referência"}
          </Link>
        </div>
      )}
      <ProductForm
        action={updateProductAction}
        reference={reference ?? undefined}
        artists={artists}
        categories={categories}
        policies={policies.filter((policy) => policy.status === "approved")}
        values={{
          ...detail.product,
          characteristics: productAttributes(detail.product.characteristics),
          simpleProduct: Boolean(
            readSimpleProductMode(detail.product.characteristics),
          ),
          optionsSnapshot: productOptionsSnapshot(detail.variations),
          variantCount: detail.variations.length,
          simpleSku: preferred?.sku,
          categoryIds: detail.categories.map((category) => category.id),
          artistCostInCents: financialPricing.find(
            (item) => item.cost.productId === id,
          )?.cost.artistCostInCents,
          policyId: financialPricing.find((item) => item.cost.productId === id)
            ?.cost.policyId,
        }}
      />
    </div>
  );
}
