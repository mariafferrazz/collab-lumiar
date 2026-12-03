import Link from "next/link";

import type { PublicCategory } from "@/types/public-catalog";

export function CatalogCategories({
  categories,
  headingId,
  directory = false,
  limit,
}: {
  categories: PublicCategory[];
  headingId: string;
  directory?: boolean;
  limit?: number;
}) {
  if (!categories.length && !directory) return null;
  const Heading = directory ? "h1" : "h2";
  const visibleCategories = categories.slice(0, limit);

  return (
    <section
      className={`py-10 sm:py-14 ${directory ? "bg-sand/45" : "bg-background"}`}
      aria-labelledby={headingId}
    >
      <div className="page-shell">
        <Heading id={headingId} className="eyebrow">
          {directory ? "CATEGORIAS" : "CATEGORIA"}
        </Heading>
        {visibleCategories.length ? (
          <ul className="mt-4 flex flex-wrap gap-3">
            {visibleCategories.map((category) => (
              <li key={category.id} className="max-w-full">
                <Link
                  className={`block rounded-xl bg-brand font-bold text-cream transition-colors hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${directory ? "min-w-28 px-5 py-3 text-base" : "px-4 py-2 text-sm"}`}
                  href={`/categorias/${category.slug}`}
                >
                  {category.name}
                  {directory && (
                    <span className="mt-0.5 block text-xs font-medium text-cream/90">
                      {category.productCount}{" "}
                      {category.productCount === 1 ? "produto" : "produtos"}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-ink/60">
            Ainda não há categorias disponíveis.
          </p>
        )}
        {visibleCategories.length < categories.length && (
          <div className="mt-5">
            <Link className="text-link" href="/categorias">
              Mostrar todas as categorias
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
