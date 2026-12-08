import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  AdminBreadcrumbs,
  AdminEmptyState,
  AdminListFilters,
  AdminLoadingState,
  AdminPageHeader,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { readAdminListParameters } from "@/lib/admin/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { database } from "@/lib/server/database";
import {
  catalogIssueLabels,
  configuredAdminTikTokTarget,
  listTikTokAdminListings,
} from "@/lib/server/tiktok-shop/admin-dashboard";
import { isTikTokShopAuthorizationEnabled } from "@/lib/server/tiktok-shop/authorization-settings";

export const metadata: Metadata = {
  title: "Anúncios TikTok Shop — Administração",
};
const path = "/admin/tiktok-shop/catalogo";

const states = [
  { value: "linked", label: "Vinculados" },
  { value: "pending", label: "Envios em conferência" },
  { value: "draft", label: "Rascunhos" },
  { value: "review", label: "Com divergência" },
  { value: "unlinked", label: "Sem vínculo" },
];

const remoteStatuses: Record<string, string> = {
  ACTIVATE: "Ativo no TikTok",
  DRAFT: "Rascunho no TikTok",
  PENDING: "Em análise no TikTok",
  FAILED: "Reprovado no TikTok",
  SELLER_DEACTIVATED: "Desativado pelo vendedor",
  PLATFORM_DEACTIVATED: "Desativado pelo TikTok",
  FREEZE: "Suspenso no TikTok",
  DELETED: "Excluído no TikTok",
};

function single(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

async function ListingsContent({
  searchParams,
}: PageProps<"/admin/tiktok-shop/catalogo">) {
  await requireAdminSession();
  const query = await searchParams;
  const input = readAdminListParameters({
    query: single(query.q),
    status: single(query.status),
    page: single(query.page),
  });
  if (!Number.isSafeInteger(input.page) || input.page > 50_000) input.page = 1;
  const target = configuredAdminTikTokTarget();
  const enabled = isTikTokShopAuthorizationEnabled();
  const listing = target
    ? await listTikTokAdminListings(database, target, input).catch(() => null)
    : null;
  const canManage =
    enabled &&
    listing?.state === "ready" &&
    listing.connection.status === "active";
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "TikTok Shop", href: "/admin/tiktok-shop" },
          { label: "Anúncios" },
        ]}
      />
      <AdminPageHeader
        eyebrow="Catálogo"
        title="Anúncios TikTok Shop"
        description="Encontre produtos vinculados, acompanhe envios e abra cada anúncio para configurar preços, categorias e SKUs."
        action={
          <Link className="button-secondary" href="/admin/produtos">
            Catálogo COLLAB
          </Link>
        }
      />
      {listing?.state === "ready" && !canManage && (
        <p className="rounded-2xl border border-brand/12 bg-surface p-4 text-sm text-muted">
          {enabled
            ? "Reconecte a loja para gerenciar os anúncios."
            : "A integração está desativada."}{" "}
          Os vínculos salvos estão disponíveis para consulta.{" "}
          <Link className="text-link" href="/admin/tiktok-shop">
            Ver conexão
          </Link>
        </p>
      )}
      {listing?.state !== "ready" ? (
        <AdminEmptyState
          title="Anúncios indisponíveis"
          description={
            listing?.state === "migration_pending"
              ? "A estrutura multicanal ainda está pendente neste banco."
              : target && !listing
                ? "Os vínculos da loja estão indisponíveis no momento."
                : "Configure e conecte a loja TikTok Shop para gerenciar os anúncios."
          }
          action={
            <Link className="button-secondary" href="/admin/tiktok-shop">
              Ver conexão
            </Link>
          }
        />
      ) : (
        <>
          <AdminListFilters
            action={path}
            query={input.query}
            status={input.status}
            statusOptions={states}
          />
          {listing.rows.length ? (
            <ul className="divide-y divide-border rounded-2xl border border-brand/12 bg-surface">
              {listing.rows.map((item) => (
                <li
                  key={item.id}
                  className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-5"
                >
                  <div className="min-w-0">
                    <Link
                      className="break-words font-bold hover:text-brand"
                      href={`/admin/produtos/${item.id}`}
                    >
                      {item.name}
                    </Link>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <AdminStatusBadge
                        status={item.external_product_id ? "active" : "draft"}
                        label={
                          item.external_product_id
                            ? "Vinculado"
                            : item.submission_phase
                              ? "Envio em conferência"
                              : item.has_draft
                                ? "Rascunho"
                                : "Sem vínculo"
                        }
                      />
                      {(item.external_product_id ||
                        item.submitted_product_id) && (
                        <span className="text-xs text-muted">
                          ID{" "}
                          {item.external_product_id ??
                            item.submitted_product_id}
                        </span>
                      )}
                      {item.remote_listing_status && (
                        <span className="text-xs text-muted">
                          {remoteStatuses[item.remote_listing_status] ??
                            item.remote_listing_status}
                        </span>
                      )}
                    </div>
                    {item.reconciliation_issue && (
                      <p className="mt-2 text-sm text-error">
                        {catalogIssueLabels[
                          item.reconciliation_issue as keyof typeof catalogIssueLabels
                        ] ?? "Anúncio em revisão"}
                      </p>
                    )}
                  </div>
                  {canManage && (
                    <Link
                      className="button-secondary justify-self-start"
                      href={`${path}/${item.id}#tts-mapping`}
                    >
                      {item.external_product_id
                        ? "Gerenciar anúncio"
                        : "Configurar anúncio"}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <AdminEmptyState
              title="Nenhum anúncio nesta seleção"
              description="Altere a busca ou o status para ver outros produtos do catálogo."
            />
          )}
          <AdminPagination
            basePath={path}
            page={input.page}
            pageSize={input.pageSize}
            total={listing.total}
            query={input.query}
            status={input.status}
          />
        </>
      )}
    </div>
  );
}

export default function ListingsPage(
  props: PageProps<"/admin/tiktok-shop/catalogo">,
) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <ListingsContent {...props} />
    </Suspense>
  );
}
