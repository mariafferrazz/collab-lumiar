import type { Metadata } from "next";
import { Suspense } from "react";

import { CartView } from "@/components/commerce/cart-view";
import { readSession } from "@/lib/server/auth-session";
import { customerAccount } from "@/lib/server/customer-account";

export const metadata: Metadata = {
  title: "Carrinho",
  description: "Revise produtos, variações e quantidades salvas no carrinho.",
};

async function CartWithCustomerPostalCode() {
  const session = await readSession();
  let defaultPostalCode: string | undefined;
  if (session) {
    try {
      const addresses = await customerAccount.addresses(session.user.id);
      defaultPostalCode =
        addresses.find(({ isDefault }) => isDefault)?.postalCode ??
        addresses[0]?.postalCode;
    } catch {
      defaultPostalCode = undefined;
    }
  }
  return <CartView defaultPostalCode={defaultPostalCode} />;
}

export default function CartPage() {
  return (
    <main id="conteudo" className="page-shell py-12 sm:py-20">
      <p className="eyebrow">Carrinho</p>
      <h1 className="mt-4 font-display text-5xl text-ink sm:text-7xl">
        Suas escolhas
      </h1>
      <p className="mb-10 mt-4 max-w-2xl text-base leading-7 text-ink/65">
        Preços, estoque e publicação são confirmados no catálogo antes de cada
        subtotal. Adicionar uma peça não reserva estoque.
      </p>
      <Suspense fallback={<CartView />}>
        <CartWithCustomerPostalCode />
      </Suspense>
    </main>
  );
}
