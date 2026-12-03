import type { ReactNode } from "react";

export function CartPageContent({ children }: { children: ReactNode }) {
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
      {children}
    </main>
  );
}
