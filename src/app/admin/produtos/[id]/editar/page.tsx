import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { updateProductAction } from "@/app/admin/actions";
import { AdminBreadcrumbs, AdminPageHeader } from "@/components/admin/admin-ui";
import { ProductForm } from "@/components/admin/product-form";
import { isUuid } from "@/lib/admin/validation";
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
  const reference = query.referencia === "local" ? review : null;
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
      <AdminPageHeader
        description={
          detail.product.publicationStatus === "published"
            ? "Salvar alterações move o produto para rascunho; publique novamente após revisar todas as dependências."
            : "Atualize os dados básicos e preserve as regras de integridade do catálogo."
        }
        eyebrow="Produtos"
        title="Editar produto"
      />
      {review && (
        <div className="grid gap-2 rounded-xl border border-border p-4">
          <p className="text-sm text-muted">
            {reference
              ? "Dados integrais do localhost carregados para revisão. Salvar move o produto para rascunho."
              : "Há uma referência integral disponível para este produto."}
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
        referenceDraft={!!reference}
        key={reference ? "referencia" : "cadastro"}
        artists={artists}
        categories={categories}
        policies={policies.filter((policy) => policy.status === "approved")}
        values={{
          ...detail.product,
          ...(reference
            ? {
                name: reference.name,
                description: reference.description,
                material: reference.material,
                productionTechnique: reference.productionTechnique,
                characteristics: reference.characteristics,
              }
            : {}),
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
