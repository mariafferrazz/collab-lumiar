import type { Metadata } from "next";
import { Suspense } from "react";

import { CatalogCategories } from "@/components/catalog/catalog-categories";
import { publicCatalog } from "@/lib/server/catalog";

export const metadata: Metadata = {
  title: "Categorias",
  description: "Navegue pelas categorias publicadas da COLLAB LUMIAR.",
};

async function CategoriesContent() {
  const categories = await publicCatalog.categories();

  return (
    <main id="conteudo">
      <CatalogCategories
        categories={categories}
        headingId="category-index-title"
        directory
      />
    </main>
  );
}

export default function CategoriesPage() {
  return (
    <Suspense
      fallback={
        <main id="conteudo" className="page-shell py-20 text-sm text-ink/60">
          Carregando categorias…
        </main>
      }
    >
      <CategoriesContent />
    </Suspense>
  );
}
