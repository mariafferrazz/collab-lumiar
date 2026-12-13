import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import {
  AdminBreadcrumbs,
  AdminEmptyState,
  AdminHeaderLink,
  AdminLoadingState,
  AdminMetricCard,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import { metaCatalogIssues } from "@/lib/catalog/meta-catalog";
import { requireAdminSession } from "@/lib/server/auth-session";
import { getMetaCatalogExport } from "@/lib/server/meta-catalog";

export const metadata: Metadata = {
  title: "Exportar para Meta — Administração",
};

async function ExportContent() {
  await requireAdminSession();
  const result = await getMetaCatalogExport();
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Produtos", href: "/admin/produtos" },
          { label: "Exportar para Meta" },
        ]}
      />
      <AdminPageHeader
        title="Exportar para Meta"
        action={
          result.state === "ready" && result.rows.length > 0 ? (
            <AdminHeaderLink
              href="/admin/produtos/exportar-meta/csv"
              icon="download"
              download
              primary
            >
              Baixar CSV
            </AdminHeaderLink>
          ) : undefined
        }
      />
      {result.state === "blocked" ? (
        <AdminEmptyState
          title="Exportação indisponível"
          description={result.reason}
        />
      ) : (
        <>
          <p className="text-sm text-muted">
            Importe o CSV no Commerce Manager.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <AdminMetricCard
              label="Produtos elegíveis"
              value={result.eligibleProducts}
            />
            <AdminMetricCard label="SKUs no CSV" value={result.rows.length} />
            <AdminMetricCard
              label="Produtos com impedimentos"
              value={result.productsWithIssues}
            />
          </div>
          {result.rows.length === 0 && (
            <AdminEmptyState
              title="Nenhum SKU elegível"
              description="Confira os impedimentos antes de gerar o CSV."
            />
          )}
          {result.issues.length > 0 && (
            <section className="overflow-x-auto rounded-2xl border border-brand/12 bg-surface p-5">
              <h2 className="mb-3 font-bold text-ink">
                Impedimentos de exportação
              </h2>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-ink/10">
                    <th className="p-2">Produto</th>
                    <th className="p-2">SKU</th>
                    <th className="p-2">O que revisar</th>
                  </tr>
                </thead>
                <tbody>
                  {result.issues.map(
                    ({ productId, productName, sku, reasons }) => (
                      <tr
                        key={`${productId}:${sku ?? ""}`}
                        className="border-b border-ink/10"
                      >
                        <td className="p-2">
                          <Link
                            href={`/admin/produtos/${productId}`}
                            className="text-link"
                          >
                            {productName}
                          </Link>
                        </td>
                        <td className="p-2">{sku ?? "—"}</td>
                        <td className="p-2">
                          {reasons
                            .map((reason) => metaCatalogIssues[reason])
                            .join(" ")}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default function MetaExportPage() {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <ExportContent />
    </Suspense>
  );
}
