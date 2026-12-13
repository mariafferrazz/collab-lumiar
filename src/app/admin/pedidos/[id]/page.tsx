import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { advanceOrderStatusAction } from "@/app/admin/actions";
import { AdminMutationForm } from "@/components/admin/admin-form";
import { AdminBreadcrumbs, AdminPageHeader } from "@/components/admin/admin-ui";
import {
  OrderDetailView,
  OrdersSchemaPending,
} from "@/components/orders/order-ui";
import { TIKTOK_NOTIFICATION_LABELS } from "@/lib/notifications/templates";
import { isOrderId } from "@/lib/orders/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { transactionalNotificationService } from "@/lib/server/notifications";
import { orderService } from "@/lib/server/orders";
import { TikTokAfterSalesPanel } from "./after-sales-panel";
import { TikTokLogisticsPanel } from "./logistics-panel";

export const metadata: Metadata = {
  title: "Detalhes do pedido — Administração",
};

const notificationKindLabels = {
  ...TIKTOK_NOTIFICATION_LABELS,
  order_awaiting_payment: "Pedido aguardando pagamento",
  payment_confirmed: "Pagamento confirmado",
  payment_not_completed: "Pagamento não concluído",
  order_preparing: "Pedido em preparação",
  order_shipped: "Pedido enviado",
  order_delivered: "Pedido entregue",
  order_cancelled: "Pedido cancelado",
  refund_confirmed: "Reembolso confirmado",
} as const;

const notificationStatusLabels = {
  pending: "Pendente",
  processing: "Envio em processamento",
  retry_scheduled: "Nova tentativa agendada",
  accepted: "Envio solicitado ao provedor",
  failed: "Falha",
  reconciliation_required: "Reconciliação necessária",
  suppressed: "Encerrada sem envio",
} as const;

const nextFulfillmentStatus = {
  paid: { status: "preparing_shipment", label: "Iniciar preparação" },
  preparing_shipment: { status: "shipped", label: "Registrar envio" },
  shipped: { status: "delivered", label: "Registrar entrega" },
} as const;

async function AdminOrderDetailContent({
  params,
  searchParams,
}: PageProps<"/admin/pedidos/[id]">) {
  await requireAdminSession();
  const { id } = await params;
  if (!isOrderId(id)) notFound();
  const [result, notifications] = await Promise.all([
    orderService.adminOrder(id),
    transactionalNotificationService.orderStates(id),
  ]);
  if (!result.available) {
    return (
      <div className="grid gap-4">
        <AdminPageHeader title="Pedido" />
        <OrdersSchemaPending admin />
      </div>
    );
  }
  if (!result.order) notFound();
  const marketplace = result.order.channel === "tiktok_shop";
  const notices = marketplace ? await searchParams : {};
  const next = marketplace
    ? undefined
    : nextFulfillmentStatus[
        result.order.status as keyof typeof nextFulfillmentStatus
      ];
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Pedidos", href: "/admin/pedidos" },
          { label: id.slice(0, 8).toUpperCase() },
        ]}
      />
      <OrderDetailView admin order={result.order} />
      {marketplace && (
        <TikTokAfterSalesPanel
          orderId={id}
          total={result.order.totalAmountInCents}
          notice={
            typeof notices.posVenda === "string" ? notices.posVenda : undefined
          }
        />
      )}
      {marketplace && (
        <TikTokLogisticsPanel
          orderId={id}
          selectedPackage={notices.pacote}
          showTracking={notices.rastreio === "1"}
          notice={
            typeof notices.logistica === "string"
              ? notices.logistica
              : undefined
          }
        />
      )}
      <section className="rounded-2xl border border-brand/15 bg-surface p-6">
        <h2 className="font-display text-3xl text-brand">Operação do pedido</h2>
        {marketplace ? (
          <p className="mt-2 text-sm leading-6 text-muted">
            Processe o pedido e acompanhe o envio no Seller Center.
          </p>
        ) : (
          <p className="mt-2 text-sm leading-6 text-muted">
            O provedor confirma o pagamento. Use estas ações para atualizar o
            envio.
          </p>
        )}
        {next ? (
          <div className="mt-5">
            <AdminMutationForm
              action={advanceOrderStatusAction}
              confirmMessage="Confirma esta transição operacional do pedido?"
              fields={{ orderId: id, nextStatus: next.status }}
              label={next.label}
              tone="primary"
            />
          </div>
        ) : !marketplace ? (
          <p className="mt-4 text-sm text-muted">
            Nenhuma transição operacional está disponível neste status.
          </p>
        ) : null}
      </section>
      <section className="rounded-2xl border border-brand/15 bg-surface p-6">
        <h2 className="font-display text-3xl text-brand">Notificações</h2>
        {!notifications.available ? (
          <p className="mt-3 text-sm leading-6 text-muted">
            A outbox da migration 0008 ainda não foi aplicada neste banco. O
            pedido continua funcional e nenhum e-mail é enviado.
          </p>
        ) : notifications.notifications.length ? (
          <ul className="mt-4 divide-y divide-border">
            {notifications.notifications.map((notification) => (
              <li
                className="flex flex-wrap justify-between gap-3 py-3 text-sm"
                key={notification.id}
              >
                <strong>{notificationKindLabels[notification.kind]}</strong>
                <span className="text-muted">
                  {notificationStatusLabels[notification.status]}
                  {notification.attemptsCount
                    ? ` · ${notification.attemptsCount} tentativa(s)`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">
            Nenhuma notificação foi registrada para este pedido.
          </p>
        )}
      </section>
    </div>
  );
}

export default function AdminOrderDetailPage(
  props: PageProps<"/admin/pedidos/[id]">,
) {
  return (
    <Suspense
      fallback={
        <p className="rounded-2xl bg-surface p-6 text-muted" role="status">
          Carregando pedido…
        </p>
      }
    >
      <AdminOrderDetailContent {...props} />
    </Suspense>
  );
}
