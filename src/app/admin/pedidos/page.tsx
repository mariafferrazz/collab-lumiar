import type { Metadata } from "next";

import { Suspense } from "react";
import { retryTikTokOrderImport } from "@/app/admin/tiktok-shop/actions";
import {
  AdminChannelFilter,
  AdminLoadingState,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import {
  AdminOrderList,
  OrdersSchemaPending,
} from "@/components/orders/order-ui";
import { readSalesChannelFilter } from "@/lib/orders/channel-routing";
import { requireAdminSession } from "@/lib/server/auth-session";
import { orderService } from "@/lib/server/orders";
import { configuredAdminTikTokTarget } from "@/lib/server/tiktok-shop/admin-dashboard";
import {
  isTikTokOrderImportEnabled,
  isTikTokShopAuthorizationEnabled,
} from "@/lib/server/tiktok-shop/authorization-settings";

export const metadata: Metadata = { title: "Pedidos — Administração" };

const importIssueLabels: Record<string, string> = {
  ORDER_ALLOCATION_UNAVAILABLE: "Confira o saldo alocado e o armazém do SKU.",
  ORDER_SKU_NOT_MAPPED: "Confira o vínculo do produto e do SKU.",
  ORDER_DETAIL_BEHIND_WEBHOOK: "Aguardando a atualização na API do TikTok.",
  ORDER_STOCK_SYNC_IN_PROGRESS: "Aguardando a sincronização do estoque.",
  ORDER_LINES_CHANGED: "Confira os itens do pedido no Seller Center.",
};

async function AdminOrdersContent({
  searchParams,
}: PageProps<"/admin/pedidos">) {
  await requireAdminSession();
  const { canal, reimportacao } = await searchParams;
  const channel = readSalesChannelFilter(canal);
  const target = channel !== "site" ? configuredAdminTikTokTarget() : null;
  const result = await orderService.adminOrders(channel, target);
  const canRetry =
    target &&
    isTikTokShopAuthorizationEnabled() &&
    isTikTokOrderImportEnabled();
  return (
    <div className="grid gap-6">
      <AdminPageHeader
        description="Consulte pedidos, itens e status do site e do TikTok Shop."
        eyebrow="Operação"
        title="Pedidos"
      />
      <AdminChannelFilter basePath="/admin/pedidos" channel={channel} />
      {channel !== "site" &&
        (reimportacao === "queued" || reimportacao === "unavailable") && (
          <p
            className="rounded-2xl border border-brand/12 bg-surface p-4 text-sm"
            role="status"
          >
            {reimportacao === "queued"
              ? "Pedido reenviado à fila de importação."
              : "A nova tentativa está indisponível. Confira a conexão e o estado da importação."}
          </p>
        )}
      {result.importIssues.length > 0 && (
        <section className="rounded-2xl border border-brand/15 bg-surface p-5">
          <h2 className="font-display text-2xl text-brand">
            Importações TikTok pendentes
          </h2>
          <ul className="mt-3 grid gap-2 text-sm">
            {result.importIssues.map((issue) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2"
                key={`${issue.connection_id}-${issue.external_order_id}`}
              >
                <p>
                  <strong>Pedido {issue.external_order_id}</strong>
                  {" · "}
                  {importIssueLabels[issue.import_error] ??
                    "Confira o pedido e o status da integração."}
                </p>
                {canRetry && issue.can_retry && (
                  <form action={retryTikTokOrderImport}>
                    <input
                      type="hidden"
                      name="orderId"
                      value={issue.external_order_id}
                    />
                    <button className="button-secondary text-xs" type="submit">
                      Tentar novamente
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.available ? (
        <AdminOrderList orders={result.orders} />
      ) : (
        <OrdersSchemaPending admin />
      )}
    </div>
  );
}

export default function AdminOrdersPage(props: PageProps<"/admin/pedidos">) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <AdminOrdersContent {...props} />
    </Suspense>
  );
}
