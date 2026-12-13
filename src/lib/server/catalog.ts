import "server-only";

import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { cache } from "react";

import {
  getDemoArtistBySegment,
  getDemoCategoryBySlug,
  getDemoCommerceProductsByIds,
  getDemoProductBySlug,
  listDemoArtists,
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
  listPersistedActiveArtists,
  listPersistedHomeProducts,
  listPersistedProductListings,
  listPersistedVisibleCategories,
  searchPersistedActiveArtists,
  searchPersistedProductListings,
} from "@/lib/catalog/public-catalog-repository";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import { isDemoShowcase } from "@/lib/demo-showcase";
import { artistVideoUrl } from "@/lib/media/artist-video";
import {
  ELISA_QUADROS_ID,
  elisaOriginalUrl,
} from "@/lib/media/elisa-originals";
import { readArtistVideo } from "@/lib/server/media/artist-video";
import type {
  AdminProductPreview,
  PublicArtist,
  PublicArtistSearchInput,
  PublicProductDetail,
  PublicProductListing,
  PublicProductSearchInput,
} from "@/types/public-catalog";

const EXPECTED_LOCAL_DATABASE_MARKER = "COLLAB_LOCAL_DEVELOPMENT_DATABASE";
let localDatabaseValidation: Promise<void> | undefined;
const readPublicArtistVideo = cache(readArtistVideo);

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

function withElisaOriginals(artist: PublicArtist): PublicArtist {
  if (artist.id !== ELISA_QUADROS_ID) return artist;

  return {
    ...artist,
    image: artist.image.src
      ? artist.image
      : { ...artist.image, src: elisaOriginalUrl("photo"), alt: artist.name },
    brandLogo: artist.brandLogo ?? { src: elisaOriginalUrl("logo"), alt: "" },
    presentationVideo: {
      src: elisaOriginalUrl("video"),
      poster: elisaOriginalUrl("poster"),
    },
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
  homeProducts: async () => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      if (!isDemoShowcase) return [];
      return listDemoProducts().map((product) => ({
        ...product,
        images: getDemoProductBySlug(product.slug)?.images ?? [product.image],
      }));
    }
    return listPersistedHomeProducts(await persistedDatabase());
  },
  activeArtists: async () => {
    if (resolvePublicCatalogSource(process.env) === "demo") {
      return isDemoShowcase ? listDemoArtists() : [];
    }
    const artists = await listPersistedActiveArtists(await persistedDatabase());
    return artists.map(withElisaOriginals);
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
      rows: result.rows.map(withElisaOriginals),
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
    if (!artist) return null;
    const profile = withElisaOriginals(artist);
    const video = await readPublicArtistVideo(profile.id).catch(() => null);
    return video
      ? {
          ...profile,
          presentationVideo: {
            src: artistVideoUrl(profile.id, video.version),
            poster: profile.image.src ?? undefined,
          },
        }
      : profile;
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
    await persistedDatabase(),
    id,
  );
  return product && withGenteDeMadeiraPresentation(product);
}

export const adminCatalogPreview = {
  byId: readAdminProductPreview,
};
