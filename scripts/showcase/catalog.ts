import "server-only";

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
import type {
  AdminProductPreview,
  PublicCatalogSource,
} from "@/types/public-catalog";

export const publicCatalog = {
  source: (): PublicCatalogSource => "demo",
  listProducts: listDemoProducts,
  searchProducts: searchDemoProducts,
  productBySlug: getDemoProductBySlug,
  commerceProductsByIds: getDemoCommerceProductsByIds,
  searchArtists: searchDemoArtists,
  artistBySegment: getDemoArtistBySegment,
  categories: listDemoCategories,
  categoryBySlug: getDemoCategoryBySlug,
};

export const adminCatalogPreview = {
  forLocalStorefront: async (
    _artistId?: string,
  ): Promise<AdminProductPreview | null> => null,
};
