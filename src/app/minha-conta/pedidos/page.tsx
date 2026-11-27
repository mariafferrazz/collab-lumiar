import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import {
  CustomerOrderList,
  OrdersSchemaPending,
} from "@/components/orders/order-ui";
import { requireCustomerAccountSession } from "@/lib/server/auth-session";
import { orderService } from "@/lib/server/orders";

export const metadata: Metadata = {
  title: "Meus pedidos",
  description: "Histórico privado de pedidos na COLLAB LUMIAR.",
};

async function OrdersContent() {
  const session = await requireCustomerAccountSession();
  const result = await orderService.customerOrders(session.user.id);
  return (
    <div className="grid gap-6">
      <header className="rounded-[2rem] border border-brand/15 bg-surface p-6 sm:p-10">
        <p className="eyebrow">Minha conta</p>
        <h1 className="mt-4 font-display text-4xl text-brand sm:text-5xl">
          Meus pedidos
        </h1>
        <p className="mt-4 max-w-2xl leading-7 text-muted">
          Acompanhe pedidos reais associados à sua conta. Pagamentos e compras
          públicas permanecem desabilitados nesta etapa.
        </p>
        <Link className="text-link mt-5 inline-flex" href="/minha-conta">
          Voltar para minha conta
        </Link>
      </header>
      {result.available ? (
        <CustomerOrderList orders={result.orders} />
      ) : (
        <OrdersSchemaPending />
      )}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <main id="conteudo" className="page-shell py-12 sm:py-20">
      <Suspense
        fallback={
          <p className="rounded-2xl bg-surface p-6 text-muted" role="status">
            Carregando seus pedidos…
          </p>
        }
      >
        <OrdersContent />
      </Suspense>
    </main>
  );
}
