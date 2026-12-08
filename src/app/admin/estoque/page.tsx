import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { updateStockAction } from "@/app/admin/actions";
import {
  AdminBreadcrumbs,
  AdminEmptyState,
  AdminListFilters,
  AdminLoadingState,
  AdminPageHeader,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { StockAdjustmentForm } from "@/components/admin/product-dependent-forms";
import { readAdminListParameters } from "@/lib/admin/validation";
import { adminCatalog } from "@/lib/server/admin/catalog";
import { requireAdminSession } from "@/lib/server/auth-session";

export const metadata: Metadata = { title: "Estoque — Administração" };

async function StockContent({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; status?: string }>;
}) {
  await requireAdminSession();
  const parameters = await searchParams;
  const input = readAdminListParameters({
    query: parameters.q,
    page: parameters.page,
    status: parameters.status,
  });
  const result = await adminCatalog.listStock(input);
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Estoque" },
        ]}
      />
      <AdminPageHeader
        description="Confira os saldos por canal e abra cada SKU para gerenciar alocações e movimentações."
        eyebrow="Operação"
        title="Estoque"
      />
      <AdminListFilters
        action="/admin/estoque"
        query={input.query}
        status={input.status}
        statusOptions={[
          { value: "available", label: "Disponível no site" },
          { value: "empty", label: "Zerado no site" },
          ...(result.channelReady
            ? [{ value: "divergent", label: "Divergência no TikTok" }]
            : []),
        ]}
      />
      {result.rows.length ? (
        <div className="overflow-x-auto rounded-2xl border border-brand/12 bg-surface">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-brand/12 bg-brand/5 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-5 py-4">Produto / SKU</th>
                <th className="px-5 py-4">Atributos</th>
                <th className="px-5 py-4">Status</th>
                <th className="px-5 py-4">Saldo livre no site</th>
                {result.channelReady && (
                  <th className="px-5 py-4">Estoque TikTok Shop</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-brand/10">
              {result.rows.map((variation) => {
                const position = result.positions.get(variation.id);
                return (
                  <tr key={variation.id}>
                    <td className="px-5 py-4">
                      <Link
                        className="font-bold hover:text-brand"
                        href={`/admin/produtos/${variation.productId}`}
                      >
                        {variation.productName}
                      </Link>
                      <p className="mt-1 text-xs text-muted">
                        {variation.sku}
                        {variation.isDefault ? " · padrão" : ""}
                      </p>
                      <Link
                        className="text-link text-xs"
                        href={`/admin/estoque/${variation.id}`}
                      >
                        Estoque por canal
                      </Link>
                    </td>
                    <td className="px-5 py-4 text-muted">
                      {[variation.color, variation.size]
                        .filter(Boolean)
                        .join(" · ") || "Sem atributos"}
                    </td>
                    <td className="px-5 py-4">
                      {variation.availableQuantity === 0 ? (
                        <AdminStatusBadge status="empty" />
                      ) : (
                        <span className="font-bold text-success">
                          {variation.availableQuantity} disponível(is)
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <StockAdjustmentForm
                        action={updateStockAction}
                        quantity={variation.availableQuantity}
                        updatedAt={variation.updatedAt}
                        variationId={variation.id}
                      />
                      {position && (
                        <p className="mt-1 text-xs text-muted">
                          {position.site_reserved} em reserva
                        </p>
                      )}
                    </td>
                    {result.channelReady && (
                      <td className="px-5 py-4">
                        {position && (
                          <>
                            <p>
                              {position.tiktok_available} livres na alocação
                            </p>
                            <p className="mt-1 text-xs text-muted">
                              {position.tiktok_reserved} em reserva
                            </p>
                            {position.observed_available !== null && (
                              <p className="mt-1 text-xs text-muted">
                                {position.observed_available} livres na última
                                leitura do TikTok
                              </p>
                            )}
                            {position.divergence && (
                              <Link
                                className="mt-2 inline-block text-link text-xs"
                                href={`/admin/estoque/${variation.id}`}
                              >
                                Conferir divergência
                              </Link>
                            )}
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <AdminEmptyState
          description="Nenhuma variação corresponde aos filtros. O estoque nasce junto das variações dos produtos."
          title="Estoque vazio"
        />
      )}
      <AdminPagination
        basePath="/admin/estoque"
        page={input.page}
        pageSize={input.pageSize}
        query={input.query}
        status={input.status}
        total={result.total}
      />
    </div>
  );
}

export default function StockAdminPage({
  searchParams,
}: PageProps<"/admin/estoque">) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <StockContent searchParams={searchParams} />
    </Suspense>
  );
}
