import { shuffle } from "@/lib/catalog/shuffle";

type Category = string | null;
type ArtistGroup<T> = { id: string; categories: Map<Category, T[]> };

function seededRandom(seed: string) {
  let state = Number.parseInt(seed, 16) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
}

export function balanceProductOrder<T>(
  products: readonly T[],
  grouping: (product: T) => { artistId: string; categoryId: Category },
  seed?: string,
): T[] {
  const random = seed ? seededRandom(seed) : Math.random;
  const artists = new Map<string, ArtistGroup<T>>();
  const remainingByCategory = new Map<Category, number>();

  for (const product of shuffle(products, random)) {
    const { artistId, categoryId } = grouping(product);
    const artist = artists.get(artistId) ?? {
      id: artistId,
      categories: new Map<Category, T[]>(),
    };
    const category = artist.categories.get(categoryId) ?? [];
    category.push(product);
    artist.categories.set(categoryId, category);
    artists.set(artistId, artist);
    remainingByCategory.set(
      categoryId,
      (remainingByCategory.get(categoryId) ?? 0) + 1,
    );
  }

  const ordered: T[] = [];
  let previousArtist: string | undefined;
  let previousCategory: Category | undefined;
  let active = [...artists.values()];

  while (active.length) {
    // Cada rodada dá uma posição a cada artista com produtos restantes.
    const round = shuffle(active, random);
    active = [];
    const forcedCategories = new Map<Category, number>();
    for (const { categories } of round) {
      if (categories.size !== 1) continue;
      const category = categories.keys().next().value ?? null;
      forcedCategories.set(category, (forcedCategories.get(category) ?? 0) + 1);
    }

    while (round.length) {
      let choice:
        | { index: number; category: Category; rank: number }
        | undefined;
      const scale = products.length + 1;
      for (const [index, artist] of round.entries()) {
        if (round.length > 1 && artist.id === previousArtist) continue;
        for (const category of artist.categories.keys()) {
          // Depois de alternar, use as categorias mais difíceis de intercalar
          // enquanto ainda existem opções de outras categorias nesta rodada.
          const rank =
            (category !== previousCategory ? scale * scale : 0) +
            (forcedCategories.get(category) ?? 0) * scale +
            (remainingByCategory.get(category) ?? 0);
          if (!choice || rank > choice.rank) choice = { index, category, rank };
        }
      }
      if (!choice) throw new Error("Rodada sem produtos disponíveis.");

      const { category, index } = choice;
      const [artist] = round.splice(index, 1);
      const options = artist.categories.get(category);
      if (!options)
        throw new Error("Categoria do produto não encontrada na rodada.");

      if (artist.categories.size === 1) {
        forcedCategories.set(
          category,
          (forcedCategories.get(category) ?? 1) - 1,
        );
      }
      ordered.push(...options.splice(-1));
      if (!options.length) artist.categories.delete(category);
      if (artist.categories.size) active.push(artist);
      remainingByCategory.set(
        category,
        (remainingByCategory.get(category) ?? 1) - 1,
      );
      previousArtist = artist.id;
      previousCategory = category;
    }
  }

  return ordered;
}

export function readCatalogSequence(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{8}$/u.test(value)
    ? value
    : undefined;
}
