import "server-only";

import { stat } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { connection } from "next/server";

import {
  getDemoArtistBySegment,
  getDemoCategoryBySlug,
  getDemoCommerceProductsByIds,
  getDemoProductBySlug,
  listDemoCategories,
  listDemoProducts,
  searchDemoArtists,
  searchDemoProducts,
} from "@/lib/catalog/demo-catalog";
import {
  getPersistedActiveArtistBySegment,
  getPersistedProductListingBySlug,
  getPersistedProductPreviewById,
  getPersistedPublicCommerceProductsByIds,
  getPersistedVisibleCategoryBySlug,
  listPersistedProductListings,
  listPersistedVisibleCategories,
  searchPersistedActiveArtists,
  searchPersistedProductListings,
} from "@/lib/catalog/public-catalog-repository";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import type {
  AdminProductPreview,
  PublicArtist,
  PublicArtistSearchInput,
  PublicProductDetail,
  PublicProductListing,
  PublicProductSearchInput,
} from "@/types/public-catalog";

const EXPECTED_LOCAL_DATABASE_MARKER = "COLLAB_LOCAL_DEVELOPMENT_DATABASE";
const ELISA_QUADROS_ID = "e5df160e-cf00-46b8-b464-a2dd0ad79a05";
const ARTIST_LOGO_PATHS: Partial<Record<string, string>> = {
  [ELISA_QUADROS_ID]: "/images/artists/logos/elisa-quadros.webp",
};
let localDatabaseValidation: Promise<void> | undefined;

async function existingPublicFile(src: string) {
  try {
    const file = await stat(join(process.cwd(), "public", src));
    return file.isFile() && file.size > 0 ? src : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function withGenteDeMadeiraPresentation<
  T extends AdminProductPreview | PublicProductListing<PublicProductDetail>,
>(product: T): T {
  if (product.slug !== "gente-de-madeira") return product;

  return {
    ...product,
    presentation: {
      gallery: "carousel",
      shippingOriginPostalCode: "28616-095",
    },
  };
}

async function withElisaPhoto(artist: PublicArtist): Promise<PublicArtist> {
  if (artist.id !== ELISA_QUADROS_ID || artist.image.src) return artist;

  const src = await existingPublicFile("/images/artists/elisa-quadros.png");
  if (!src) return artist;

  return { ...artist, image: { ...artist.image, src, alt: artist.name } };
}

async function withArtistCardImages(
  artist: PublicArtist,
): Promise<PublicArtist> {
  const artistWithPhoto = await withElisaPhoto(artist);
  const logoPath = ARTIST_LOGO_PATHS[artist.id];
  if (!logoPath || !artistWithPhoto.image.src) return artistWithPhoto;

  const src = await existingPublicFile(logoPath);
  return src
    ? { ...artistWithPhoto, brandLogo: { src, alt: "" } }
    : artistWithPhoto;
}

async function withArtistPresentation(artist: PublicArtist) {
  if (artist.id !== ELISA_QUADROS_ID) return artist;

  const src = await existingPublicFile("/videos/elisa-quadros.mp4");
  return {
    ...artist,
    presentationVideo: src
      ? {
          src,
          poster: await existingPublicFile("/images/elisa-quadros-poster.webp"),
        }
      : undefined,
  };
}

async function localDatabase() {
  if (resolvePublicCatalogSource(process.env) !== "persisted-local") {
    throw new Error(
      "A consulta persistida foi bloqueada fora do ambiente local explícito.",
    );
  }

  // O driver pode abrir uma conexão SCRAM na primeira consulta.
  await connection();
  const { database } = await import("@/lib/server/database");
  localDatabaseValidation ??= (async () => {
    const rows = await database.execute<{
      marker: string | null;
      versionNumber: number;
    }>(sql`
      select
        shobj_description(oid, 'pg_database') as marker,
        current_setting('server_version_num')::integer as "versionNumber"
      from pg_database
      where datname = current_database()
    `);
    const observed = rows[0];
    if (
      observed?.marker !== EXPECTED_LOCAL_DATABASE_MARKER ||
      observed.versionNumber < 180_000 ||
      observed.versionNumber >= 190_000
    ) {
      throw new Error(
        "O catálogo foi bloqueado porque o PostgreSQL local não possui a identidade esperada.",
      );
    }
  })();
  await localDatabaseValidation;
  return database;
}

export async function persistedDatabase() {
  if (resolvePublicCatalogSource(process.env) !== "persisted-railway") {
    return localDatabase();
  }
  await connection();
  const { assertConfiguredRailwayDatabase, database } = await import(
    "@/lib/server/database"
  );
  await assertConfiguredRailwayDatabase();
  return database;
}

export const publicCatalog = {
  source: () => resolvePublicCatalogSource(process.env),
  listProducts: async (artistId?: string) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return listDemoProducts(artistId);
    }
    return listPersistedProductListings(await persistedDatabase(), artistId);
  },
  searchProducts: async (input: PublicProductSearchInput) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return searchDemoProducts(input);
    }
    return searchPersistedProductListings(await persistedDatabase(), input);
  },
  productBySlug: async (slug: string) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return getDemoProductBySlug(slug);
    }
    const product = await getPersistedProductListingBySlug(
      await persistedDatabase(),
      slug,
    );
    return product && withGenteDeMadeiraPresentation(product);
  },
  commerceProductsByIds: async (productIds: string[]) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return getDemoCommerceProductsByIds(productIds);
    }
    return getPersistedPublicCommerceProductsByIds(
      await persistedDatabase(),
      productIds,
    );
  },
  searchArtists: async (input: PublicArtistSearchInput) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return searchDemoArtists(input);
    }
    const result = await searchPersistedActiveArtists(
      await persistedDatabase(),
      input,
    );
    return {
      ...result,
      rows: await Promise.all(result.rows.map(withArtistCardImages)),
    };
  },
  artistBySegment: async (segment: string) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return getDemoArtistBySegment(segment);
    }
    const artist = await getPersistedActiveArtistBySegment(
      await persistedDatabase(),
      segment,
    );
    return artist && withArtistPresentation(await withElisaPhoto(artist));
  },
  categories: async () => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return listDemoCategories();
    }
    return listPersistedVisibleCategories(await persistedDatabase());
  },
  categoryBySlug: async (slug: string) => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return getDemoCategoryBySlug(slug);
    }
    return getPersistedVisibleCategoryBySlug(await persistedDatabase(), slug);
  },
};

async function readAdminProductPreview(id: string) {
  const product = await getPersistedProductPreviewById(
    await localDatabase(),
    id,
  );
  return product && withGenteDeMadeiraPresentation(product);
}

export const adminCatalogPreview = {
  byId: readAdminProductPreview,
};
