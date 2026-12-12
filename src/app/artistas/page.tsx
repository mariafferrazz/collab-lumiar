import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ArtistCard } from "@/components/artist/artist-card";
import { SearchIcon } from "@/components/ui/icons";
import { readPublicArtistSearchInput } from "@/lib/catalog/public-query";
import { publicPageMetadata } from "@/lib/seo/site";
import { publicCatalog } from "@/lib/server/catalog";

export const metadata: Metadata = publicPageMetadata({
  path: "/artistas",
  title: "Artistas de Lumiar e região",
  description:
    "Conheça os artistas e produtores de Lumiar, Nova Friburgo e região que integram a loja colaborativa COLLAB.",
});

async function ArtistsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parameters = await searchParams;
  const input = readPublicArtistSearchInput({
    q: parameters.q,
    pagina: parameters.pagina,
  });
  const result = await publicCatalog.searchArtists(input);

  const pageHref = (page: number) => {
    const query = new URLSearchParams();
    if (input.query) query.set("q", input.query);
    if (page > 1) query.set("pagina", String(page));
    return query.size ? `/artistas?${query}` : "/artistas";
  };

  return (
    <main id="conteudo" className="page-shell py-10 sm:py-14">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="eyebrow">ARTISTAS</h1>
        <form action="/artistas" className="relative w-full sm:w-80">
          <label>
            <span className="sr-only">Pesquisar artistas</span>
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-ink/45" />
            <input
              className="h-12 w-full rounded-full border border-ink/15 bg-paper pl-11 pr-24 text-sm"
              defaultValue={input.query}
              name="q"
              placeholder="Nome do artista"
              type="search"
            />
          </label>
          <button
            className="absolute right-1 top-1 h-10 rounded-full bg-brand px-4 text-xs font-bold text-cream"
            type="submit"
          >
            Buscar
          </button>
        </form>
      </div>

      <section aria-labelledby="lista-artistas">
        <h2 id="lista-artistas" className="sr-only">
          Lista de artistas
        </h2>
        {result.rows.length ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {result.rows.map((artist) => (
              <ArtistCard key={artist.id} artist={artist} />
            ))}
          </div>
        ) : (
          <div className="rounded-[1.6rem] border border-dashed border-brand/20 bg-surface p-8 text-center">
            <h3 className="font-display text-3xl text-ink">
              Nenhum artista encontrado
            </h3>
            <p className="mt-2 text-sm text-ink/60">
              Ajuste a busca ou aguarde a ativação de novos perfis.
            </p>
          </div>
        )}
        {result.totalPages > 1 ? (
          <nav
            className="mt-10 flex items-center justify-center gap-3"
            aria-label="Paginação de artistas"
          >
            {result.page > 1 ? (
              <Link
                className="button-secondary"
                href={pageHref(result.page - 1)}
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
                href={pageHref(result.page + 1)}
              >
                Próxima
              </Link>
            ) : null}
          </nav>
        ) : null}
      </section>
    </main>
  );
}

export default function ArtistsPage({ searchParams }: PageProps<"/artistas">) {
  return (
    <Suspense
      fallback={
        <main id="conteudo" className="page-shell py-20 text-sm text-ink/60">
          Carregando artistas…
        </main>
      }
    >
      <ArtistsContent searchParams={searchParams} />
    </Suspense>
  );
}
