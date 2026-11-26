"use client";

import Link from "next/link";

import { useCommerceValidation } from "@/components/commerce/use-commerce-validation";
import { ProductGrid } from "@/components/product/product-grid";

export function FavoritesView() {
  const {
    favoriteProductIds,
    hydrated,
    data,
    loading,
    error,
    storageError,
    removeFavorites,
  } = useCommerceValidation();
  if (!hydrated || (loading && !data)) {
    return <FavoritesStatus>Atualizando seus favoritos…</FavoritesStatus>;
  }
  if (!favoriteProductIds.length) {
    return (
      <FavoritesStatus>
        <span className="block font-display text-4xl text-ink">
          Você ainda não salvou nenhuma peça.
        </span>
        <Link className="button-primary mt-6" href="/produtos">
          Explorar a curadoria
        </Link>
      </FavoritesStatus>
    );
  }
  if (error || !data) {
    return (
      <FavoritesStatus>
        Não foi possível confirmar os favoritos no catálogo público agora.
      </FavoritesStatus>
    );
  }
  return (
    <div>
      {data.unavailableFavoriteProductIds.length ? (
        <div className="mb-7 flex flex-col gap-3 rounded-2xl border border-brand/15 bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink/65">
            {data.unavailableFavoriteProductIds.length} favorito(s) arquivado(s)
            ou indisponível(is) foram ocultados.
          </p>
          <button
            type="button"
            className="text-sm font-bold text-brand underline"
            onClick={() => removeFavorites(data.unavailableFavoriteProductIds)}
          >
            Remover indisponíveis
          </button>
        </div>
      ) : null}
      {data.favorites.length ? (
        <ProductGrid products={data.favorites} eagerFirstImage />
      ) : (
        <FavoritesStatus>
          Nenhum dos produtos salvos continua disponível no catálogo público.
        </FavoritesStatus>
      )}
      {storageError ? (
        <p className="mt-5 text-sm font-semibold text-error" role="alert">
          {storageError}
        </p>
      ) : null}
    </div>
  );
}

function FavoritesStatus({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[1.6rem] border border-dashed border-brand/20 bg-surface p-8 text-center text-sm text-ink/60">
      {children}
    </div>
  );
}
