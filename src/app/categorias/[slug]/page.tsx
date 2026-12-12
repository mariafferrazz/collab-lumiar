import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ProductGrid } from "@/components/product/product-grid";
import { categories as demoCategories } from "@/data/catalog";
import { readPublicProductSearchInput } from "@/lib/catalog/public-query";
import { catalogSeoPath, noIndex, publicPageMetadata } from "@/lib/seo/site";
import { publicCatalog } from "@/lib/server/catalog";
import type { PublicProductSearchInput } from "@/types/public-catalog";

type CategoryPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export function generateStaticParams() {
  return demoCategories.map((category) => ({ slug: category.slug }));
}

export async function generateMetadata({
  params,
}: Pick<CategoryPageProps, "params">): Promise<Metadata> {
  const { slug } = await params;
  const category = await publicCatalog.categoryBySlug(slug);
  if (!category) return { title: "Categoria não encontrada", robots: noIndex };
  return publicPageMetadata({
    path: catalogSeoPath("categorias", category.slug),
    title: category.name,
    description:
      category.description ??
      `Artesanato e produtos autorais em ${category.name}, na curadoria da COLLAB Lumiar.`,
  });
}

function categoryHref(
  slug: string,
  input: PublicProductSearchInput,
  page: number,
) {
  const parameters = new URLSearchParams();
  if (input.query) parameters.set("q", input.query);
  if (input.availability !== "all") {
    parameters.set("disponibilidade", input.availability);
  }
  if (input.sort !== "newest") parameters.set("ordem", input.sort);
  if (page > 1) parameters.set("pagina", String(page));
  const query = parameters.toString();
  return query ? `/categorias/${slug}?${query}` : `/categorias/${slug}`;
}

async function CategoryContent({ params, searchParams }: CategoryPageProps) {
  const [{ slug }, rawParameters] = await Promise.all([params, searchParams]);
  const category = await publicCatalog.categoryBySlug(slug);
  if (!category) notFound();
  const input = readPublicProductSearchInput({
    q: rawParameters.q,
    categoria: slug,
    disponibilidade: rawParameters.disponibilidade,
    ordem: rawParameters.ordem,
    pagina: rawParameters.pagina,
  });
  const [products, categories] = await Promise.all([
    publicCatalog.searchProducts(input),
    publicCatalog.categories(),
  ]);
  const parent = category.parentId
    ? categories.find((candidate) => candidate.id === category.parentId)
    : null;
  const children = categories.filter(
    (candidate) => candidate.parentId === category.id,
  );

  return (
    <main id="conteudo" className="page-shell py-10 sm:py-14">
      <section aria-labelledby="category-products">
        <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <h1 id="category-products" className="eyebrow lg:max-w-[30%]">
            {category.name}
          </h1>
          <form
            className="flex min-w-0 flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-end"
            action={`/categorias/${slug}`}
          >
            <input
              aria-label="Pesquisar produtos"
              className="h-11 min-w-0 rounded-full border border-ink/15 bg-paper px-4 text-sm"
              defaultValue={input.query}
              name="q"
              placeholder="Produto ou artista"
              type="search"
            />
            <select
              aria-label="Filtrar por disponibilidade"
              className="h-11 rounded-full border border-ink/15 bg-paper px-4 text-sm"
              defaultValue={input.availability}
              name="disponibilidade"
            >
              <option value="all">Todo o estoque</option>
              <option value="in-stock">Disponíveis</option>
              <option value="out-of-stock">Esgotados</option>
            </select>
            <select
              aria-label="Ordenar produtos"
              className="h-11 rounded-full border border-ink/15 bg-paper px-4 text-sm"
              defaultValue={input.sort}
              name="ordem"
            >
              <option value="newest">Novidades</option>
              <option value="name-asc">Nome: A–Z</option>
              <option value="price-asc">Menor preço</option>
              <option value="price-desc">Maior preço</option>
            </select>
            <button className="button-primary" type="submit">
              Aplicar filtros
            </button>
          </form>
        </div>
        {products.rows.length ? (
          <ProductGrid products={products.rows} eagerFirstImage />
        ) : (
          <p className="rounded-2xl border border-dashed border-brand/20 p-7 text-sm text-ink/60">
            Nenhum produto público corresponde aos filtros desta categoria.
          </p>
        )}
        {products.totalPages > 1 ? (
          <nav
            className="mt-10 flex items-center justify-center gap-3"
            aria-label="Paginação da categoria"
          >
            {products.page > 1 ? (
              <Link
                className="button-secondary"
                href={categoryHref(slug, input, products.page - 1)}
              >
                Anterior
              </Link>
            ) : null}
            <span className="text-sm text-ink/60">
              Página {products.page} de {products.totalPages}
            </span>
            {products.page < products.totalPages ? (
              <Link
                className="button-secondary"
                href={categoryHref(slug, input, products.page + 1)}
              >
                Próxima
              </Link>
            ) : null}
          </nav>
        ) : null}
      </section>

      {parent || children.length ? (
        <nav
          className="mt-8 flex flex-wrap gap-2"
          aria-label="Categorias relacionadas"
        >
          {parent && (
            <Link
              className="button-secondary"
              href={`/categorias/${parent.slug}`}
            >
              {parent.name}
            </Link>
          )}
          {children.map((child) => (
            <Link
              className="button-secondary"
              href={`/categorias/${child.slug}`}
              key={child.id}
            >
              {child.name}
            </Link>
          ))}
        </nav>
      ) : null}
    </main>
  );
}

export default function CategoryPage(props: CategoryPageProps) {
  return (
    <Suspense
      fallback={
        <main id="conteudo" className="page-shell py-20 text-sm text-ink/60">
          Carregando categoria…
        </main>
      }
    >
      <CategoryContent {...props} />
    </Suspense>
  );
}
