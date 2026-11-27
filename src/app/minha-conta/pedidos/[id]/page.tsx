import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import {
  OrderDetailView,
  OrdersSchemaPending,
} from "@/components/orders/order-ui";
import { isOrderId } from "@/lib/orders/validation";
import { requireCustomerAccountSession } from "@/lib/server/auth-session";
import { orderService } from "@/lib/server/orders";

export const metadata: Metadata = { title: "Detalhes do pedido" };

async function CustomerOrderDetailContent({
  params,
}: PageProps<"/minha-conta/pedidos/[id]">) {
  const session = await requireCustomerAccountSession();
  const { id } = await params;
  if (!isOrderId(id)) notFound();
  const result = await orderService.customerOrder(session.user.id, id);
  if (!result.available) {
    return <OrdersSchemaPending />;
  }
  if (!result.order) notFound();
  return (
    <>
      <Link className="text-link mb-5 inline-flex" href="/minha-conta/pedidos">
        ← Meus pedidos
      </Link>
      <OrderDetailView order={result.order} />
    </>
  );
}

export default function CustomerOrderDetailPage(
  props: PageProps<"/minha-conta/pedidos/[id]">,
) {
  return (
    <main id="conteudo" className="page-shell py-12 sm:py-20">
      <Suspense
        fallback={
          <p className="rounded-2xl bg-surface p-6 text-muted" role="status">
            Carregando pedido…
          </p>
        }
      >
        <CustomerOrderDetailContent {...props} />
      </Suspense>
    </main>
  );
}
