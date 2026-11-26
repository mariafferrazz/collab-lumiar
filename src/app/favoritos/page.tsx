import type { Metadata } from "next";

import { FavoritesView } from "@/components/commerce/favorites-view";

export const metadata: Metadata = {
  title: "Favoritos",
  description: "Produtos autorais salvos neste navegador.",
};

export default function FavoritesPage() {
  return (
    <main id="conteudo" className="page-shell py-12 sm:py-20">
      <p className="eyebrow">Favoritos</p>
      <h1 className="mt-4 font-display text-5xl text-ink sm:text-7xl">
        Peças para rever
      </h1>
      <p className="mb-10 mt-4 max-w-2xl text-base leading-7 text-ink/65">
        Esta lista fica somente neste navegador e sempre respeita a situação
        atual do catálogo público.
      </p>
      <FavoritesView />
    </main>
  );
}
