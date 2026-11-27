import type { Metadata } from "next";

import { AdminPageHeader } from "@/components/admin/admin-ui";
import {
  AdminOrderList,
  OrdersSchemaPending,
} from "@/components/orders/order-ui";
import { requireAdminSession } from "@/lib/server/auth-session";
import { orderService } from "@/lib/server/orders";

export const metadata: Metadata = { title: "Pedidos — Administração" };

export default async function AdminOrdersPage() {
  await requireAdminSession();
  const result = await orderService.adminOrders();
  return (
    <div className="grid gap-6">
      <AdminPageHeader
        description="Consulta protegida de pedidos, itens e estados. Nenhuma ação administrativa desta tela confirma pagamentos."
        eyebrow="Operação"
        title="Pedidos"
      />
      {result.available ? (
        <AdminOrderList orders={result.orders} />
      ) : (
        <OrdersSchemaPending admin />
      )}
    </div>
  );
}
