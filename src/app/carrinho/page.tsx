import type { Metadata } from "next";

import { CartView } from "@/components/commerce/cart-view";

export const metadata: Metadata = {
  title: "Carrinho",
  description: "Revise produtos, variações e quantidades salvas no carrinho.",
};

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
      <CartView />
    </main>
  );
}
