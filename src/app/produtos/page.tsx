import { randomBytes } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { CatalogCategories } from "@/components/catalog/catalog-categories";
import { CatalogSequence } from "@/components/catalog/catalog-sequence";
import { ProductGrid } from "@/components/product/product-grid";
import { SearchIcon } from "@/components/ui/icons";
import { readPublicProductSearchInput } from "@/lib/catalog/public-query";
import { publicPageMetadata } from "@/lib/seo/site";
import { publicCatalog } from "@/lib/server/catalog";
import type { PublicProductSearchInput } from "@/types/public-catalog";

export const metadata: Metadata = publicPageMetadata({
  path: "/produtos",
  title: "Artesanato e produtos autorais",
  description:
    "Explore peças feitas à mão por artistas de Lumiar, Nova Friburgo e região na loja colaborativa COLLAB.",
});

function catalogHref(input: PublicProductSearchInput, page: number): string {
  const parameters = new URLSearchParams();
  if (input.query) parameters.set("q", input.query);
  if (input.category) parameters.set("categoria", input.category);
  if (input.artist) parameters.set("artista", input.artist);
  if (input.availability !== "all") {
    parameters.set("disponibilidade", input.availability);
  }
  if (input.sort !== "balanced") parameters.set("ordem", input.sort);
  if (input.sequence) parameters.set("sequencia", input.sequence);
  if (page > 1) parameters.set("pagina", String(page));
  const query = parameters.toString();
  return query ? `/produtos?${query}` : "/produtos";
}

async function ProductsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parameters = await searchParams;
  const input = readPublicProductSearchInput(
    {
      q: parameters.q,
      categoria: parameters.categoria,
      artista: parameters.artista,
      disponibilidade: parameters.disponibilidade,
      ordem: parameters.ordem,
      pagina: parameters.pagina,
      sequencia: parameters.sequencia,
    },
    "balanced",
  );
  if (input.sort === "balanced" && !input.sequence) {
    await connection();
    input.sequence = randomBytes(4).toString("hex");
  }
  const [result, categories] = await Promise.all([
    publicCatalog.searchProducts(input),
    publicCatalog.categories(),
  ]);

  return (
    <main id="conteudo">
      {input.sequence && <CatalogSequence sequence={input.sequence} />}
      <section
        id="catalogo"
        className="bg-sand/45 py-10 sm:py-14"
        aria-labelledby="produtos-lista-title"
      >
        <div className="page-shell">
          <div className="mb-7 space-y-4">
            <h1 id="produtos-lista-title" className="eyebrow">
              TODOS OS PRODUTOS
            </h1>

            <form
              action="/produtos"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(12rem,1fr)_11rem_11rem_11rem_auto]"
            >
              {input.sequence && (
                <input name="sequencia" type="hidden" value={input.sequence} />
              )}
              {input.artist && (
                <input name="artista" type="hidden" value={input.artist} />
              )}
              <label className="relative">
                <span className="sr-only">Pesquisar produtos</span>
                <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-ink/45" />
                <input
                  type="search"
                  name="q"
                  defaultValue={input.query}
                  placeholder="Produto ou artista"
                  className="h-12 w-full rounded-full border border-ink/15 bg-paper pl-11 pr-4 text-sm placeholder:text-ink/40"
                />
              </label>
              <label>
                <span className="sr-only">Filtrar por categoria</span>
                <select
                  name="categoria"
                  defaultValue={input.category ?? ""}
                  className="h-12 w-full rounded-full border border-ink/15 bg-paper px-4 text-sm text-ink/70"
                >
                  <option value="">Todas as categorias</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.slug}>
                      {category.parentSlug ? "↳ " : ""}
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="sr-only">Filtrar por disponibilidade</span>
                <select
                  name="disponibilidade"
                  defaultValue={input.availability}
                  className="h-12 w-full rounded-full border border-ink/15 bg-paper px-4 text-sm text-ink/70"
                >
                  <option value="all">Todo o estoque</option>
                  <option value="in-stock">Disponíveis</option>
                  <option value="out-of-stock">Esgotados</option>
                </select>
              </label>
              <label>
                <span className="sr-only">Ordenar produtos</span>
                <select
                  name="ordem"
                  defaultValue={input.sort}
                  className="h-12 w-full rounded-full border border-ink/15 bg-paper px-4 text-sm text-ink/70"
                >
                  <option value="balanced">Ordem equilibrada</option>
                  <option value="newest">Novidades</option>
                  <option value="name-asc">Nome: A–Z</option>
                  <option value="name-desc">Nome: Z–A</option>
                  <option value="price-asc">Menor preço</option>
                  <option value="price-desc">Maior preço</option>
                </select>
              </label>
              <button
                type="submit"
                className="h-12 rounded-full bg-brand px-5 text-sm font-bold text-cream"
              >
                Filtrar
              </button>
            </form>
          </div>
          {result.rows.length ? (
            <ProductGrid products={result.rows} eagerFirstImage />
          ) : (
            <div className="rounded-[1.6rem] border border-dashed border-brand/20 bg-paper p-8 text-center">
              <h3 className="font-display text-3xl text-ink">
                Nenhum produto encontrado
              </h3>
              <p className="mt-2 text-sm text-ink/60">
                Ajuste os filtros ou aguarde a publicação de novos produtos.
              </p>
            </div>
          )}
          {result.totalPages > 1 ? (
            <nav
              className="mt-10 flex items-center justify-center gap-3"
              aria-label="Paginação do catálogo"
            >
              {result.page > 1 ? (
                <Link
                  className="button-secondary"
                  href={catalogHref(input, result.page - 1)}
                >
                  Anterior
                </Link>
              ) : null}
              <span className="text-sm text-ink/60">
                Página {result.page} de {result.totalPages}
              </span>
              {result.page < result.totalPages ? (
                <Link
                  className="button-secondary"
                  href={catalogHref(input, result.page + 1)}
                >
                  Próxima
                </Link>
              ) : null}
            </nav>
          ) : null}
        </div>
      </section>

      <CatalogCategories categories={categories} headingId="categorias-title" />
    </main>
  );
}

export default function ProductsPage({ searchParams }: PageProps<"/produtos">) {
  return (
    <Suspense
      fallback={
        <main id="conteudo" className="page-shell py-20 text-sm text-ink/60">
          Carregando o catálogo…
        </main>
      }
    >
      <ProductsContent searchParams={searchParams} />
    </Suspense>
  );
}
