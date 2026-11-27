import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { AdminBreadcrumbs } from "@/components/admin/admin-ui";
import {
  OrderDetailView,
  OrdersSchemaPending,
} from "@/components/orders/order-ui";
import { isOrderId } from "@/lib/orders/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { orderService } from "@/lib/server/orders";

export const metadata: Metadata = {
  title: "Detalhes do pedido — Administração",
};

async function AdminOrderDetailContent({
  params,
}: PageProps<"/admin/pedidos/[id]">) {
  await requireAdminSession();
  const { id } = await params;
  if (!isOrderId(id)) notFound();
  const result = await orderService.adminOrder(id);
  if (!result.available) return <OrdersSchemaPending admin />;
  if (!result.order) notFound();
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
