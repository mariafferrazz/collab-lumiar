import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/admin-ui";

import type {
  AdminOrderSummary,
  OrderDetail,
  OrderSummary,
} from "@/lib/orders/types";
import {
  ORDER_STATUS_LABELS,
  TIKTOK_ORDER_STATUS_LABELS,
} from "@/lib/orders/types";
import { PAYMENT_STATUS_LABELS } from "@/lib/payments/types";

function money(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value / 100);
}

function dateTime(value: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(value);
}

export function OrderStatusBadge({
  status,
  externalStatus,
}: Pick<OrderSummary, "status" | "externalStatus">) {
  const positive = new Set([
    "paid",
    "preparing_shipment",
    "shipped",
    "delivered",
  ]);
  const negative = new Set(["cancelled", "expired"]);
  const style = positive.has(status)
    ? "bg-success/10 text-success"
    : negative.has(status)
      ? "bg-error/10 text-error"
      : "bg-brand/8 text-brand";
  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${style}`}
    >
      {(externalStatus && TIKTOK_ORDER_STATUS_LABELS[externalStatus]) ||
        ORDER_STATUS_LABELS[status]}
    </span>
  );
}

export function OrdersSchemaPending({ admin = false }: { admin?: boolean }) {
  return (
    <div className="rounded-2xl border border-dashed border-brand/25 bg-surface p-7 text-center">
      <h2 className="font-display text-3xl text-brand">
        Estrutura de pedidos ainda não ativada
      </h2>
      <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-muted">
        A migration 0004 está preparada, mas não foi aplicada neste banco. A
        ativação exige backup, ensaio e autorização separados.
      </p>
      {!admin ? (
        <Link className="button-secondary mt-6" href="/minha-conta">
          Voltar para minha conta
        </Link>
      ) : null}
    </div>
  );
}

export function CustomerOrderList({ orders }: { orders: OrderSummary[] }) {
  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-brand/25 bg-surface p-8 text-center">
        <h2 className="font-display text-3xl text-brand">
          Nenhum pedido ainda
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted">
          Quando compras reais estiverem disponíveis, seus pedidos aparecerão
          aqui. Nenhum registro demonstrativo foi criado.
        </p>
        <Link className="button-primary mt-6" href="/produtos">
          Conhecer o catálogo
        </Link>
      </div>
    );
  }
  return (
    <div className="grid gap-4">
      {orders.map((order) => (
        <article
          className="rounded-2xl border border-brand/15 bg-surface p-5 sm:p-6"
          key={order.id}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
                Pedido{" "}
                {order.externalOrderId ?? order.id.slice(0, 8).toUpperCase()}
              </p>
              <p className="mt-2 text-sm text-muted">
                {dateTime(order.createdAt)}
              </p>
              <p className="mt-3 font-display text-3xl text-brand">
                {money(
                  order.totalAmountInCents ?? order.merchandiseSubtotalInCents,
                )}
              </p>
              {order.totalAmountInCents === null ? (
                <p className="mt-1 text-xs text-muted">
                  Frete ainda não calculado.
                </p>
              ) : null}
            </div>
            <div className="grid justify-items-end gap-4">
              <OrderStatusBadge status={order.status} />
              {order.payment ? (
                <span className="text-xs font-bold text-muted">
                  {PAYMENT_STATUS_LABELS[order.payment.status]}
                </span>
              ) : null}
              <Link
                className="text-link text-sm"
                href={`/minha-conta/pedidos/${order.id}`}
              >
                Ver detalhes
              </Link>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

export function AdminOrderList({ orders }: { orders: AdminOrderSummary[] }) {
  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-brand/25 bg-surface p-8 text-center">
        <h2 className="font-display text-3xl text-brand">
          Nenhum pedido nesta seleção
        </h2>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-2xl border border-brand/12 bg-surface">
      <ul className="divide-y divide-border">
        {orders.map((order) => (
          <li
            className="grid gap-3 p-5 md:grid-cols-[1fr_auto_auto] md:items-center"
            key={order.id}
          >
            <div>
              <Link
                className="font-bold text-ink hover:text-brand"
                href={`/admin/pedidos/${order.id}`}
              >
                Pedido{" "}
                {order.externalOrderId ?? order.id.slice(0, 8).toUpperCase()}
              </Link>
              <p className="mt-1 text-xs text-muted">
                {order.channel === "tiktok_shop"
                  ? "TikTok Shop"
                  : ["Site COLLAB", order.customerName, order.customerEmail]
                      .filter(Boolean)
                      .join(" · ")}
                {" · "}
                {dateTime(order.createdAt)}
              </p>
            </div>
            <OrderStatusBadge
              status={order.status}
              externalStatus={order.externalStatus}
            />
            <span className="text-xs font-bold text-muted">
              {order.channel === "tiktok_shop"
                ? "Pagamento no TikTok Shop"
                : order.payment
                  ? PAYMENT_STATUS_LABELS[order.payment.status]
                  : "Sem pagamento"}
            </span>
            <strong className="text-brand">
              {money(
                order.totalAmountInCents ?? order.merchandiseSubtotalInCents,
              )}
            </strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OrderDetailView({
  order,
  admin = false,
}: {
  order: OrderDetail;
  admin?: boolean;
}) {
  return (
    <div className="grid gap-6">
      {admin ? (
        <AdminPageHeader
          title={`Pedido ${order.externalOrderId ?? order.id.slice(0, 8).toUpperCase()}`}
          meta={`${order.channel === "tiktok_shop" ? "TikTok Shop" : "Site COLLAB"} · ${dateTime(order.createdAt)}`}
          action={
            <OrderStatusBadge
              status={order.status}
              externalStatus={order.externalStatus}
            />
          }
        />
      ) : (
        <section className="rounded-2xl border border-brand/15 bg-surface p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="eyebrow">
                Pedido{" "}
                {order.externalOrderId ?? order.id.slice(0, 8).toUpperCase()}
              </p>
              <h1 className="mt-3 font-display text-4xl text-brand">
                Detalhes do pedido
              </h1>
              <p className="mt-3 text-sm text-muted">
                Criado em {dateTime(order.createdAt)}
              </p>
            </div>
            <OrderStatusBadge
              status={order.status}
              externalStatus={order.externalStatus}
            />
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-brand/15 bg-surface p-6">
        <h2 className="font-display text-3xl text-brand">Itens</h2>
        <ul className="mt-5 divide-y divide-border">
          {order.items.map((item) => (
            <li
              className="grid gap-2 py-4 sm:grid-cols-[1fr_auto]"
              key={item.id}
            >
              <div>
                <strong className="text-ink">{item.productName}</strong>
                <p className="mt-1 text-sm text-muted">
                  {item.artistName} · SKU {item.sku} · {item.quantity}{" "}
                  unidade(s)
                </p>
                {admin && item.financialPolicyCode ? (
                  <p className="mt-1 text-xs text-muted">
                    Política {item.financialPolicyCode} v
                    {item.financialPolicyVersion} · cálculo{" "}
                    {item.financialCalculationVersion}
                  </p>
                ) : null}
              </div>
              <span className="font-bold text-brand">
                {money(item.subtotalInCents)}
              </span>
            </li>
          ))}
        </ul>
        <dl className="mt-5 grid gap-2 border-t border-border pt-5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Mercadorias</dt>
            <dd className="font-bold">
              {money(order.merchandiseSubtotalInCents)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Frete</dt>
            <dd>
              {order.shippingAmountInCents === null
                ? "Não calculado"
                : money(order.shippingAmountInCents)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 text-base">
            <dt className="font-bold">Total</dt>
            <dd className="font-bold text-brand">
              {order.totalAmountInCents === null
                ? "Pendente"
                : money(order.totalAmountInCents)}
            </dd>
          </div>
        </dl>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-brand/15 bg-surface p-6">
          <h2 className="font-display text-3xl text-brand">Entrega</h2>
          {order.postalCode ? (
            <address className="mt-4 not-italic leading-7 text-muted">
              <strong className="text-ink">{order.recipientName}</strong>
              <br />
              {order.street}, {order.number}
              {order.complement ? ` · ${order.complement}` : ""}
              <br />
              {order.neighborhood} · {order.city}/{order.stateCode}
              <br />
              CEP {order.postalCode.slice(0, 5)}-{order.postalCode.slice(5)}
            </address>
          ) : (
            <p className="mt-4 text-sm text-muted">
              Consulte a entrega no Seller Center.
            </p>
          )}
        </section>
        <section className="rounded-2xl border border-brand/15 bg-surface p-6">
          <h2 className="font-display text-3xl text-brand">Pagamento</h2>
          {order.channel === "tiktok_shop" ? (
            <p className="mt-4 text-sm text-muted">
              Pagamento administrado pelo TikTok Shop.
            </p>
          ) : order.payment ? (
            <dl className="mt-4 grid gap-3 text-sm">
              <div>
                <dt className="text-muted">Status</dt>
                <dd className="font-bold text-ink">
                  {PAYMENT_STATUS_LABELS[order.payment.status]}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Forma</dt>
                <dd className="font-bold text-ink">
                  {order.payment.paymentTypeId ??
                    order.payment.paymentMethodId ??
                    "Ainda não informada"}
                </dd>
              </div>
              {admin && order.payment.providerPaymentId ? (
                <div>
                  <dt className="text-muted">Referência operacional</dt>
                  <dd className="break-all font-mono text-xs text-ink">
                    {order.payment.providerPaymentId}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <p className="mt-4 text-sm leading-6 text-muted">
              Nenhuma tentativa de pagamento registrada.
            </p>
          )}
        </section>
        <section className="rounded-2xl border border-brand/15 bg-surface p-6">
          <h2 className="font-display text-3xl text-brand">Histórico</h2>
          <ol className="mt-4 grid gap-3">
            {order.history.map((event) => (
              <li
                className="border-l-2 border-brand/20 pl-4 text-sm"
                key={event.id}
              >
                <strong className="text-ink">
                  {event.source === "tiktok_shop" && event.nextStatus === "paid"
                    ? TIKTOK_ORDER_STATUS_LABELS.ON_HOLD
                    : ORDER_STATUS_LABELS[event.nextStatus]}
                </strong>
                <span className="mt-1 block text-xs text-muted">
                  {dateTime(event.createdAt)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
