import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type * as schema from "@/db/schema";
import { artists } from "@/db/schema/artists";
import { categories, productCategories, products } from "@/db/schema/catalog";
import { productVariations } from "@/db/schema/inventory";
import { shippingProfiles } from "@/db/schema/logistics";
import {
  artistImages,
  mediaAssets,
  mediaVariants,
  productImages,
  productMediaLinks,
} from "@/db/schema/media";
import { readArtistBiography } from "@/lib/catalog/artist-biography";
import { balanceProductOrder } from "@/lib/catalog/balanced-order";
import type { MetaCatalogProduct } from "@/lib/catalog/meta-catalog";
import {
  PRODUCT_MODE_KEY,
  productAttributes,
  readSimpleProductMode,
} from "@/lib/catalog/product-mode";
import {
  hasCurrentVariationPrice,
  pricedPublishedProduct,
  siteProductIsCommercial,
  siteVariationHasShippingProfile,
  siteVariationIsCommercial,
  storefrontVisibleProduct,
  validatedPublicPrice,
  validatedVariationPrice,
} from "@/lib/catalog/site-eligibility";
import { CATALOG_IMAGE_MIN_DIMENSION } from "@/lib/media/types";
import { catalogSeoPath } from "@/lib/seo/site";
import type { PublicCommerceProduct } from "@/types/commerce";
import type {
  AdminProductPreview,
  PaginatedResult,
  PublicArtist,
  PublicArtistSearchInput,
  PublicCatalogImage,
  PublicCategory,
  PublicProductDetail,
  PublicProductListing,
  PublicProductSearchInput,
  PublicProductSort,
  PublicProductSummary,
  PublicProductVariation,
} from "@/types/public-catalog";

type CatalogDatabase = PostgresJsDatabase<typeof schema>;

async function mediaSchemaReady(database: CatalogDatabase): Promise<boolean> {
  const rows = await database.execute<{ ready: boolean }>(
    sql`SELECT to_regclass('public.media_assets') IS NOT NULL AS ready`,
  );
  return rows[0]?.ready === true;
}

async function readPrimaryProductMedia(
  database: CatalogDatabase,
  productIds: string[],
) {
  if (!productIds.length || !(await mediaSchemaReady(database))) {
    return new Map<string, { assetId: string; alt: string }>();
  }
  const rows = await database
    .select({
      productId: productImages.productId,
      assetId: mediaAssets.id,
      alt: productImages.altText,
    })
    .from(productImages)
    .innerJoin(
      productMediaLinks,
      eq(productMediaLinks.productImageId, productImages.id),
    )
    .innerJoin(mediaAssets, eq(mediaAssets.id, productMediaLinks.mediaAssetId))
    .innerJoin(mediaVariants, eq(mediaVariants.mediaAssetId, mediaAssets.id))
    .where(
      and(
        inArray(productImages.productId, productIds),
        eq(productImages.isPrimary, true),
        eq(mediaAssets.productId, productImages.productId),
        eq(mediaAssets.status, "ready"),
        eq(mediaVariants.kind, "card"),
      ),
    );
  return new Map(rows.map((row) => [row.productId, row]));
}

type ArtistCardMedia = Partial<Record<"profile" | "logo", PublicCatalogImage>>;

async function readArtistCardMedia(
  database: CatalogDatabase,
  artistIds: string[],
) {
  const byArtist = new Map<string, ArtistCardMedia>();
  if (!artistIds.length || !(await mediaSchemaReady(database))) {
    return byArtist;
  }
  const rows = await database
    .select({
      artistId: artistImages.artistId,
      role: artistImages.role,
      kind: mediaVariants.kind,
      assetId: mediaAssets.id,
      alt: artistImages.altText,
    })
    .from(artistImages)
    .innerJoin(mediaAssets, eq(mediaAssets.id, artistImages.mediaAssetId))
    .innerJoin(mediaVariants, eq(mediaVariants.mediaAssetId, mediaAssets.id))
    .where(
      and(
        inArray(artistImages.artistId, artistIds),
        eq(mediaAssets.artistId, artistImages.artistId),
        eq(mediaAssets.status, "ready"),
        or(
          and(
            eq(artistImages.role, "profile"),
            eq(mediaVariants.kind, "artist_profile"),
          ),
          and(
            sql`${artistImages.role}::text = 'logo'`,
            sql`${mediaVariants.kind}::text = 'artist_logo'`,
          ),
        ),
      ),
    );
  for (const row of rows) {
    if (row.role !== "profile" && row.role !== "logo") continue;
    const entry = byArtist.get(row.artistId) ?? {};
    entry[row.role] = {
      src: `/media/public/${row.assetId}/${row.kind}`,
      alt: row.alt,
    };
    byArtist.set(row.artistId, entry);
  }
  return byArtist;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const availableProductQuantity = sql<number>`coalesce((
  select sum("product_variations"."available_quantity")::integer
  from "product_variations"
  where "product_variations"."product_id" = "products"."id"
    and ${siteVariationIsCommercial}
), 0)`;

const publicSalePrice = sql<number | null>`case
  when ${storefrontVisibleProduct} then ${validatedPublicPrice}
end`;

function publicProductSelection() {
  return {
    id: products.id,
    slug: products.slug,
    name: products.name,
    description: products.description,
    priceInCents: publicSalePrice,
    commerciallyEligible: siteProductIsCommercial,
    simpleProduct: sql<boolean>`coalesce(${products.characteristics} -> ${PRODUCT_MODE_KEY} ->> 'kind' = 'simple', false)`,
    artistId: artists.id,
    artistName: artists.artisticName,
    artistBiography: artists.biography,
    primaryImageAlt: sql<string | null>`(
      select primary_image."alt_text"
      from "product_images" primary_image
      where primary_image."product_id" = "products"."id"
        and primary_image."is_primary" = true
      limit 1
    )`,
    availableQuantity: availableProductQuantity,
    defaultVariation: sql<{
      id: string;
      availableQuantity: number;
    } | null>`(
      select json_build_object(
        'id', "product_variations"."id",
        'availableQuantity', "product_variations"."available_quantity"
      )
      from "product_variations"
      where "product_variations"."product_id" = "products"."id"
        and "product_variations"."is_active" = true
        and ${siteVariationIsCommercial}
      order by "product_variations"."is_default" desc, "product_variations"."sku"
      limit 1
    )`,
    categoryRows: sql<Array<{ id: string; slug: string; name: string }>>`
      coalesce((
        select json_agg(
          json_build_object(
            'id', category."id",
            'slug', category."slug",
            'name', category."name"
          ) order by category."display_order", category."name", category."id"
        )
        from "product_categories" product_category
        inner join "categories" category
          on category."id" = product_category."category_id"
        where product_category."product_id" = "products"."id"
      ), '[]'::json)
    `,
  };
}

function selectPublicProductRows(
  database: CatalogDatabase,
  conditions: SQL[],
  sort: PublicProductSort,
) {
  return database
    .select(publicProductSelection())
    .from(products)
    .innerJoin(artists, eq(products.artistId, artists.id))
    .where(and(...conditions))
    .orderBy(...productOrder(sort));
}

type PublicProductRow = Awaited<
  ReturnType<typeof selectPublicProductRows>
>[number];

function shortDescription(description: string | null): string {
  const normalized = description?.trim() ?? "";
  return normalized.length > 150
    ? `${normalized.slice(0, 147).trimEnd()}…`
    : normalized;
}

function mapProductListingRow(
  row: PublicProductRow,
  media?: { assetId: string; alt: string },
): PublicProductListing {
  const availableForSale = row.commerciallyEligible;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortDescription: shortDescription(row.description),
    priceInCents: row.priceInCents,
    artist: {
      id: row.artistId,
      pathSegment: row.artistId,
      name: row.artistName,
      brandName: readArtistBiography(row.artistBiography).brandName,
    },
    categories: row.categoryRows,
    image: {
      src: media ? `/media/public/${media.assetId}/card` : null,
      alt:
        media?.alt ??
        row.primaryImageAlt ??
        `Imagem de ${row.name} ainda não disponível`,
    },
    availableQuantity: availableForSale ? row.availableQuantity : null,
    defaultVariation: availableForSale ? row.defaultVariation : null,
    source: "persisted-local",
  };
}

function mapPublicProductRow(
  row: PublicProductRow,
  media?: { assetId: string; alt: string },
): PublicProductSummary {
  if (row.priceInCents === null) {
    throw new Error("Produto público sem preço validado.");
  }
  return {
    ...mapProductListingRow(row, media),
    priceInCents: row.priceInCents,
  };
}

function productConditions(
  input: PublicProductSearchInput,
  visibility: SQL,
): SQL[] {
  const conditions: SQL[] = [visibility];
  if (input.query) {
    const pattern = `%${input.query}%`;
    const searchCondition = or(
      ilike(products.name, pattern),
      ilike(artists.artisticName, pattern),
    );
    if (searchCondition) conditions.push(searchCondition);
  }
  if (input.artist) {
    conditions.push(
      UUID_PATTERN.test(input.artist)
        ? eq(artists.id, input.artist)
        : sql`false`,
    );
  }
  if (input.category) {
    conditions.push(sql`exists (
      with recursive selected_categories as (
        select selected."id"
        from "categories" selected
        where selected."slug" = ${input.category}
        union all
        select child."id"
        from "categories" child
        inner join selected_categories parent
          on child."parent_id" = parent."id"
      )
      select 1
      from "product_categories" filtered_category
      inner join selected_categories
        on selected_categories."id" = filtered_category."category_id"
      where filtered_category."product_id" = "products"."id"
    )`);
  }
  if (input.availability === "in-stock") {
    conditions.push(
      siteProductIsCommercial,
      sql`${availableProductQuantity} > 0`,
    );
  } else if (input.availability === "out-of-stock") {
    conditions.push(
      sql`(not ${siteProductIsCommercial} or ${availableProductQuantity} = 0)`,
    );
  }
  return conditions;
}

function productOrder(sort: PublicProductSort): SQL[] {
  if (sort === "balanced") return [asc(products.id)];
  if (sort === "name-asc") {
    return [asc(products.name), asc(products.id)];
  }
  if (sort === "name-desc") {
    return [desc(products.name), asc(products.id)];
  }
  if (sort === "price-asc") {
    return [
      sql`${publicSalePrice} asc nulls last`,
      asc(products.name),
      asc(products.id),
    ];
  }
  if (sort === "price-desc") {
    return [
      sql`${publicSalePrice} desc nulls last`,
      asc(products.name),
      asc(products.id),
    ];
  }
  return [
    desc(sql`coalesce(${products.publishedAt}, ${products.createdAt})`),
    asc(products.name),
    asc(products.id),
  ];
}

async function searchBalancedProductRows(
  database: CatalogDatabase,
  input: PublicProductSearchInput,
  conditions: SQL[],
) {
  // Leia apenas os identificadores de ordenação antes de carregar a página.
  const candidates = await database
    .select({
      id: products.id,
      artistId: products.artistId,
      categoryId: sql<string | null>`(
        select category.id
        from product_categories link
        join categories category on category.id = link.category_id
        where link.product_id = ${products.id}
        order by category.display_order, category.name, category.id
        limit 1
      )`,
    })
    .from(products)
    .innerJoin(artists, eq(products.artistId, artists.id))
    .where(and(...conditions))
    .orderBy(asc(products.id));
  const ordered = balanceProductOrder(
    candidates,
    (candidate) => candidate,
    input.sequence ?? "00000001",
  );
  const offset = (input.page - 1) * input.pageSize;
  const ids = ordered
    .slice(offset, offset + input.pageSize)
    .map(({ id }) => id);
  const rows = ids.length
    ? await selectPublicProductRows(
        database,
        [...conditions, inArray(products.id, ids)],
        "balanced",
      )
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    rows: await withPrimaryMedia(
      database,
      ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [row] : [];
      }),
    ),
    page: input.page,
    pageSize: input.pageSize,
    total: candidates.length,
    totalPages: Math.max(Math.ceil(candidates.length / input.pageSize), 1),
  };
}

async function searchProductRows(
  database: CatalogDatabase,
  input: PublicProductSearchInput,
  visibility: SQL,
) {
  const conditions = productConditions(input, visibility);
  if (input.sort === "balanced")
    return searchBalancedProductRows(database, input, conditions);
  const [rows, totalRows] = await Promise.all([
    selectPublicProductRows(database, conditions, input.sort)
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    database
      .select({ total: sql<number>`count(*)::integer` })
      .from(products)
      .innerJoin(artists, eq(products.artistId, artists.id))
      .where(and(...conditions)),
  ]);
  const total = totalRows[0]?.total ?? 0;
  return {
    rows: await withPrimaryMedia(database, rows),
    page: input.page,
    pageSize: input.pageSize,
    total,
    totalPages: Math.max(Math.ceil(total / input.pageSize), 1),
  };
}

async function withPrimaryMedia(
  database: CatalogDatabase,
  rows: PublicProductRow[],
) {
  const media = await readPrimaryProductMedia(
    database,
    rows.map(({ id }) => id),
  );
  return rows.map((row) => ({ row, media: media.get(row.id) }));
}

export async function listPersistedProductListings(
  database: CatalogDatabase,
  artistId?: string,
): Promise<PublicProductListing[]> {
  const conditions: SQL[] = [storefrontVisibleProduct];
  if (artistId) conditions.push(eq(products.artistId, artistId));
  const rows = await selectPublicProductRows(database, conditions, "newest");
  return (await withPrimaryMedia(database, rows)).map(({ row, media }) =>
    mapProductListingRow(row, media),
  );
}

export async function listPersistedHomeProducts(database: CatalogDatabase) {
  const products = await listPersistedProductListings(database);
  const rows = await readProcessedProductImages(
    database,
    products.map(({ id }) => id),
    "card",
  );
  const galleries = new Map<string, Map<string, PublicCatalogImage>>();
  for (const { productId, assetId, alt, variantKind, checksum } of rows) {
    const gallery =
      galleries.get(productId) ?? new Map<string, PublicCatalogImage>();
    if (!gallery.has(checksum)) {
      gallery.set(checksum, {
        src: `/media/public/${assetId}/${variantKind}`,
        alt,
      });
    }
    galleries.set(productId, gallery);
  }
  return products.map((product) => ({
    ...product,
    images: [...(galleries.get(product.id)?.values() ?? [product.image])],
  }));
}

export async function searchPersistedPublishedProducts(
  database: CatalogDatabase,
  input: PublicProductSearchInput,
): Promise<PaginatedResult<PublicProductSummary>> {
  const result = await searchProductRows(
    database,
    input,
    pricedPublishedProduct,
  );
  return {
    ...result,
    rows: result.rows.map(({ row, media }) => mapPublicProductRow(row, media)),
  };
}

export async function searchPersistedProductListings(
  database: CatalogDatabase,
  input: PublicProductSearchInput,
): Promise<PaginatedResult<PublicProductListing>> {
  const result = await searchProductRows(
    database,
    input,
    storefrontVisibleProduct,
  );
  return {
    ...result,
    rows: result.rows.map(({ row, media }) => mapProductListingRow(row, media)),
  };
}

export async function listPersistedPublishedProducts(
  database: CatalogDatabase,
  options: { limit?: number; offset?: number } = {},
): Promise<PublicProductSummary[]> {
  const pageSize = Math.min(Math.max(options.limit ?? 24, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  const result = await searchPersistedPublishedProducts(database, {
    query: "",
    category: null,
    artist: null,
    availability: "all",
    sort: "newest",
    page: Math.floor(offset / pageSize) + 1,
    pageSize,
  });
  return result.rows;
}

async function readActiveVariationRows(
  database: CatalogDatabase,
  productIds: string[],
) {
  if (!productIds.length) return [];
  return database
    .select({
      productId: productVariations.productId,
      id: productVariations.id,
      sku: productVariations.sku,
      color: productVariations.color,
      size: productVariations.size,
      availableQuantity: productVariations.availableQuantity,
      characteristics: productVariations.characteristics,
      validatedPriceInCents: validatedVariationPrice,
      hasCurrentPrice: hasCurrentVariationPrice,
      hasShippingProfile: siteVariationHasShippingProfile,
      isDefault: productVariations.isDefault,
    })
    .from(productVariations)
    .where(
      and(
        inArray(productVariations.productId, productIds),
        eq(productVariations.isActive, true),
      ),
    )
    .orderBy(
      asc(productVariations.productId),
      desc(productVariations.isDefault),
      asc(productVariations.sku),
    );
}

type PublicVariationRow = Awaited<
  ReturnType<typeof readActiveVariationRows>
>[number];

function publicVariationPrice(
  variation: PublicVariationRow,
  fallbackPriceInCents: number | null,
): number | null {
  if (!variation.hasCurrentPrice) return null;
  return variation.validatedPriceInCents ?? fallbackPriceInCents;
}

function mapPublicVariation(
  variation: PublicVariationRow,
  fallbackPriceInCents: number | null,
  imageById?: ReadonlyMap<string, PublicCatalogImage>,
  simpleProduct = false,
): PublicProductVariation {
  const { Tipo: type, Essência: essence } = variation.characteristics;
  const typeLabel = typeof type === "string" ? type.trim() : "";
  const essenceLabel = typeof essence === "string" ? essence.trim() : "";
  const optionName = typeLabel ? "Tipo" : essenceLabel ? "Essência" : undefined;
  const genericLabel =
    [variation.color, variation.size].filter(Boolean).join(" · ") ||
    variation.sku;
  const sourceImage = variation.characteristics.productImageId;
  const image =
    typeof sourceImage === "string" ? imageById?.get(sourceImage) : undefined;
  return {
    id: variation.id,
    label: simpleProduct
      ? "Unidade"
      : typeLabel || essenceLabel || genericLabel,
    optionName: simpleProduct ? undefined : optionName,
    image: simpleProduct ? undefined : image,
    color: simpleProduct ? null : variation.color,
    size: simpleProduct ? null : variation.size,
    availableQuantity: variation.availableQuantity,
    priceInCents: publicVariationPrice(variation, fallbackPriceInCents),
    isDefault: variation.isDefault,
  };
}

export async function readMetaCatalogProducts(
  database: CatalogDatabase,
): Promise<MetaCatalogProduct[]> {
  const selection = publicProductSelection();
  const rows = await database
    .select({
      id: products.id,
      slug: products.slug,
      name: products.name,
      description: products.description,
      status: products.publicationStatus,
      artistName: artists.artisticName,
      biography: artists.biography,
      publicListing: sql<boolean>`${pricedPublishedProduct}`,
      productPriceInCents: validatedPublicPrice,
      simpleProduct: selection.simpleProduct,
      categories: selection.categoryRows,
    })
    .from(products)
    .innerJoin(artists, eq(products.artistId, artists.id))
    .orderBy(asc(products.name), asc(products.id));
  const ids = rows
    .filter(({ status }) => status === "published")
    .map(({ id }) => id);
  const [variations, categoryTree, stock, media] = ids.length
    ? await Promise.all([
        readActiveVariationRows(database, ids),
        database
          .select({
            id: categories.id,
            name: categories.name,
            parentId: categories.parentId,
          })
          .from(categories),
        database.execute<{
          id: string;
          available: number;
        }>(sql`
          SELECT ${productVariations.id} AS id,
            CASE WHEN balance.exclusive_channel = 'tiktok_shop' THEN 0
                 ELSE balance.site_available END AS available
          FROM ${productVariations}
          INNER JOIN stock_balances balance
            ON balance.variation_id = ${productVariations.id}
          WHERE ${inArray(productVariations.productId, ids)}
            AND ${eq(productVariations.isActive, true)}
        `),
        database
          .select({
            productId: productImages.productId,
            id: mediaAssets.id,
            primary: productImages.isPrimary,
          })
          .from(productImages)
          .innerJoin(
            productMediaLinks,
            eq(productMediaLinks.productImageId, productImages.id),
          )
          .innerJoin(
            mediaAssets,
            and(
              eq(mediaAssets.id, productMediaLinks.mediaAssetId),
              eq(mediaAssets.productId, productImages.productId),
            ),
          )
          .innerJoin(
            mediaVariants,
            eq(mediaVariants.mediaAssetId, mediaAssets.id),
          )
          .where(
            and(
              inArray(productImages.productId, ids),
              eq(mediaAssets.status, "ready"),
              eq(mediaVariants.kind, "gallery"),
              gte(mediaVariants.width, CATALOG_IMAGE_MIN_DIMENSION),
              gte(mediaVariants.height, CATALOG_IMAGE_MIN_DIMENSION),
            ),
          )
          .orderBy(asc(productImages.displayOrder), asc(productImages.id)),
      ])
    : ([[], [], [], []] as const);

  const categoryById = new Map(categoryTree.map((row) => [row.id, row]));
  const stockById = new Map(stock.map((row) => [row.id, row]));
  const variationsByProduct = Map.groupBy(
    variations,
    ({ productId }) => productId,
  );
  const mediaByProduct = Map.groupBy(media, ({ productId }) => productId);

  return rows.map((row) => {
    const categoryParts: string[] = [];
    const visited = new Set<string>();
    let categoryId: string | undefined = row.categories[0]?.id;
    while (categoryId && !visited.has(categoryId)) {
      visited.add(categoryId);
      const node = categoryById.get(categoryId);
      if (!node) break;
      categoryParts.unshift(node.name);
      categoryId = node.parentId ?? undefined;
    }
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      status: row.status,
      publicListing: row.publicListing,
      productPriceInCents: row.productPriceInCents,
      artistName:
        readArtistBiography(row.biography).brandName ?? row.artistName,
      categoryPath: categoryId ? null : categoryParts.join(" > ") || null,
      images: mediaByProduct.get(row.id) ?? [],
      variations: (variationsByProduct.get(row.id) ?? []).map((variation) => {
        const balance = stockById.get(variation.id);
        return {
          id: variation.id,
          sku: variation.sku,
          color: row.simpleProduct ? null : variation.color,
          size: row.simpleProduct ? null : variation.size,
          priceInCents: publicVariationPrice(
            variation,
            row.productPriceInCents,
          ),
          available: balance?.available ?? null,
          hasShippingProfile: variation.hasShippingProfile,
        };
      }),
    };
  });
}

export async function getPersistedPublicCommerceProductsByIds(
  database: CatalogDatabase,
  productIds: string[],
): Promise<PublicCommerceProduct[]> {
  const validIds = [
    ...new Set(productIds.filter((id) => UUID_PATTERN.test(id)).slice(0, 50)),
  ];
  if (!validIds.length) return [];
  const rows = await database
    .select(publicProductSelection())
    .from(products)
    .innerJoin(artists, eq(products.artistId, artists.id))
    .where(and(pricedPublishedProduct, inArray(products.id, validIds)));
  const rowIds = rows.map(({ id }) => id);
  const [primaryMedia, variationRows] = await Promise.all([
    readPrimaryProductMedia(database, rowIds),
    readActiveVariationRows(
      database,
      rows
        .filter(({ commerciallyEligible }) => commerciallyEligible)
        .map(({ id }) => id),
    ),
  ]);
  const variationsByProduct = new Map<string, PublicVariationRow[]>();
  for (const variation of variationRows) {
    const current = variationsByProduct.get(variation.productId) ?? [];
    current.push(variation);
    variationsByProduct.set(variation.productId, current);
  }
  return rows.map((row) => {
    const product = mapPublicProductRow(row, primaryMedia.get(row.id));
    return {
      product,
      variations: (variationsByProduct.get(row.id) ?? [])
        .filter((variation) => variation.hasShippingProfile)
        .map((variation) =>
          mapPublicVariation(
            variation,
            product.priceInCents,
            undefined,
            row.simpleProduct,
          ),
        )
        .filter(({ priceInCents }) => priceInCents !== null),
    };
  });
}

async function readProcessedProductImages(
  database: CatalogDatabase,
  productIds: string[],
  kind: "card" | "gallery",
) {
  if (!productIds.length || !(await mediaSchemaReady(database))) return [];
  return database
    .select({
      productId: productImages.productId,
      imageId: productImages.id,
      assetId: mediaAssets.id,
      alt: productImages.altText,
      variantKind: mediaVariants.kind,
      checksum: mediaAssets.originalSha256,
    })
    .from(productImages)
    .innerJoin(
      productMediaLinks,
      eq(productMediaLinks.productImageId, productImages.id),
    )
    .innerJoin(mediaAssets, eq(mediaAssets.id, productMediaLinks.mediaAssetId))
    .innerJoin(mediaVariants, eq(mediaVariants.mediaAssetId, mediaAssets.id))
    .where(
      and(
        inArray(productImages.productId, productIds),
        eq(mediaAssets.productId, productImages.productId),
        eq(mediaAssets.status, "ready"),
        kind === "card"
          ? inArray(mediaVariants.kind, ["card", "gallery"])
          : eq(mediaVariants.kind, "gallery"),
      ),
    )
    .orderBy(
      desc(productImages.isPrimary),
      asc(productImages.displayOrder),
      asc(productImages.id),
      desc(eq(mediaVariants.kind, "card")),
    );
}

async function readProductImages(
  database: CatalogDatabase,
  productId: string,
  access: "public" | "admin",
) {
  const images = await database
    .select({
      alt: productImages.altText,
      isPrimary: productImages.isPrimary,
    })
    .from(productImages)
    .where(eq(productImages.productId, productId))
    .orderBy(
      desc(productImages.isPrimary),
      asc(productImages.displayOrder),
      asc(productImages.id),
    );
  const processedImages = await readProcessedProductImages(
    database,
    [productId],
    "gallery",
  );
  const imageById = new Map(
    processedImages.map(({ imageId, assetId, alt }) => [
      imageId,
      { src: `/media/${access}/${assetId}/gallery`, alt },
    ]),
  );
  const generalGallery = [...imageById.values()];
  return {
    images:
      generalGallery.length || access === "public"
        ? generalGallery
        : images.map(({ alt }) => ({ src: null, alt })),
    hasPrimaryImage: images.some(({ isPrimary }) => isPrimary),
    imageById,
  };
}

async function readProductRelations(
  database: CatalogDatabase,
  productId: string,
  fallbackPriceInCents: number | null,
  access: "public" | "admin" = "public",
  simpleProduct = false,
) {
  const [{ images, hasPrimaryImage, imageById }, variations, logistics] =
    await Promise.all([
      readProductImages(database, productId, access),
      readActiveVariationRows(database, [productId]),
      database
        .select({
          itemWeightGrams: shippingProfiles.itemWeightGrams,
          packageWeightGrams: shippingProfiles.packageWeightGrams,
          packageHeightCm: shippingProfiles.packageHeightCm,
          packageWidthCm: shippingProfiles.packageWidthCm,
          packageLengthCm: shippingProfiles.packageLengthCm,
          isFragile: shippingProfiles.isFragile,
          shipsSeparately: shippingProfiles.shipsSeparately,
        })
        .from(shippingProfiles)
        .where(
          simpleProduct
            ? or(
                eq(shippingProfiles.productId, productId),
                inArray(
                  shippingProfiles.variationId,
                  database
                    .select({ id: productVariations.id })
                    .from(productVariations)
                    .where(
                      and(
                        eq(productVariations.productId, productId),
                        eq(productVariations.isActive, true),
                      ),
                    ),
                ),
              )
            : eq(shippingProfiles.productId, productId),
        )
        .orderBy(desc(sql`${shippingProfiles.variationId} IS NOT NULL`))
        .limit(1),
    ]);

  function displayOrder({ characteristics }: PublicVariationRow) {
    const order = characteristics.displayOrder;
    return typeof order === "number" &&
      Number.isSafeInteger(order) &&
      order >= 0
      ? order
      : Number.MAX_SAFE_INTEGER;
  }

  const options = variations.toSorted(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      displayOrder(a) - displayOrder(b),
  );
  return {
    images,
    hasPrimaryImage,
    variations: options.flatMap((variation) => {
      const entry = mapPublicVariation(
        variation,
        fallbackPriceInCents,
        imageById,
        simpleProduct,
      );
      if (access === "admin") return [entry];
      if (fallbackPriceInCents === null) {
        return [{ ...entry, priceInCents: null, availableQuantity: 0 }];
      }
      return variation.hasShippingProfile && entry.priceInCents !== null
        ? [entry]
        : [];
    }),
    logistics: logistics[0] ?? null,
  };
}

async function readProductDetailRow(
  database: CatalogDatabase,
  slug: string,
  visibility: SQL,
) {
  const rows = await database
    .select({
      ...publicProductSelection(),
      material: products.material,
      productionTechnique: products.productionTechnique,
      characteristics: products.characteristics,
    })
    .from(products)
    .innerJoin(artists, eq(products.artistId, artists.id))
    .where(and(visibility, eq(products.slug, slug)))
    .limit(1);
  return rows[0];
}

export async function getPersistedProductListingBySlug(
  database: CatalogDatabase,
  slug: string,
): Promise<PublicProductListing<PublicProductDetail> | null> {
  const row = await readProductDetailRow(
    database,
    slug,
    storefrontVisibleProduct,
  );
  if (!row) return null;
  const primaryMedia = await readPrimaryProductMedia(database, [row.id]);
  return mapPublishedProductDetail(database, row, primaryMedia.get(row.id));
}

export async function getPersistedPublishedProductBySlug(
  database: CatalogDatabase,
  slug: string,
): Promise<PublicProductDetail | null> {
  const row = await readProductDetailRow(
    database,
    slug,
    pricedPublishedProduct,
  );
  if (!row || row.priceInCents === null) return null;
  const primaryMedia = await readPrimaryProductMedia(database, [row.id]);
  return {
    ...(await mapPublishedProductDetail(
      database,
      row,
      primaryMedia.get(row.id),
    )),
    priceInCents: row.priceInCents,
  };
}

async function mapPublishedProductDetail(
  database: CatalogDatabase,
  row: NonNullable<Awaited<ReturnType<typeof readProductDetailRow>>>,
  media: { assetId: string; alt: string } | undefined,
): Promise<PublicProductListing<PublicProductDetail>> {
  const summary = mapProductListingRow(row, media);
  const simpleProduct = Boolean(readSimpleProductMode(row.characteristics));
  const { hasPrimaryImage: _hasPrimaryImage, ...relations } =
    await readProductRelations(
      database,
      row.id,
      row.commerciallyEligible ? summary.priceInCents : null,
      "public",
      simpleProduct,
    );
  return {
    ...summary,
    description: row.description ?? "",
    material: row.material ?? "",
    productionTechnique: row.productionTechnique ?? "",
    characteristics: productAttributes(row.characteristics),
    simpleProduct,
    ...relations,
  };
}

function instagramUrl(handle: string | null): string | null {
  return handle ? `https://www.instagram.com/${handle}/` : null;
}

const publicProductCountForArtist = sql<number>`(
  select count(*)::integer
  from "products"
  where ${eq(products.artistId, artists.id)} and ${storefrontVisibleProduct}
)`;

function mapArtistRow(
  row: {
    id: string;
    name: string;
    biography: string;
    instagramHandle: string | null;
    productCount: number;
  },
  media?: ArtistCardMedia,
): PublicArtist {
  const { biography, brandName, brandInstagramHandle } = readArtistBiography(
    row.biography,
  );
  return {
    id: row.id,
    pathSegment: row.id,
    name: row.name,
    biography,
    brandName,
    brandInstagramUrl: instagramUrl(brandInstagramHandle ?? null) ?? undefined,
    image: media?.profile ?? {
      src: null,
      alt: `Fotografia de ${row.name} ainda não disponível`,
    },
    brandLogo: media?.logo,
    instagramUrl: instagramUrl(row.instagramHandle),
    productCount: row.productCount,
  };
}

function selectActiveArtistRows(database: CatalogDatabase, conditions: SQL[]) {
  return database
    .select({
      id: artists.id,
      name: artists.artisticName,
      biography: artists.biography,
      instagramHandle: artists.instagramHandle,
      productCount: publicProductCountForArtist,
    })
    .from(artists)
    .where(and(...conditions))
    .orderBy(asc(artists.artisticName), asc(artists.id));
}

export async function listPersistedActiveArtists(database: CatalogDatabase) {
  const rows = await selectActiveArtistRows(database, [
    eq(artists.isActive, true),
  ]);
  const artistMedia = await readArtistCardMedia(
    database,
    rows.map(({ id }) => id),
  );
  return rows.map((row) => mapArtistRow(row, artistMedia.get(row.id)));
}

export async function searchPersistedActiveArtists(
  database: CatalogDatabase,
  input: PublicArtistSearchInput,
): Promise<PaginatedResult<PublicArtist>> {
  const conditions: SQL[] = [eq(artists.isActive, true)];
  if (input.query) {
    conditions.push(ilike(artists.artisticName, `%${input.query}%`));
  }
  const [rows, totalRows] = await Promise.all([
    selectActiveArtistRows(database, conditions)
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    database
      .select({ total: sql<number>`count(*)::integer` })
      .from(artists)
      .where(and(...conditions)),
  ]);
  const total = totalRows[0]?.total ?? 0;
  const artistMedia = await readArtistCardMedia(
    database,
    rows.map(({ id }) => id),
  );
  return {
    rows: rows.map((row) => mapArtistRow(row, artistMedia.get(row.id))),
    page: input.page,
    pageSize: input.pageSize,
    total,
    totalPages: Math.max(Math.ceil(total / input.pageSize), 1),
  };
}

export async function getPersistedActiveArtistBySegment(
  database: CatalogDatabase,
  segment: string,
): Promise<PublicArtist | null> {
  if (!UUID_PATTERN.test(segment)) return null;
  const rows = await database
    .select({
      id: artists.id,
      name: artists.artisticName,
      biography: artists.biography,
      instagramHandle: artists.instagramHandle,
      productCount: publicProductCountForArtist,
    })
    .from(artists)
    .where(and(eq(artists.id, segment), eq(artists.isActive, true)))
    .limit(1);
  if (!rows[0]) return null;
  const artistMedia = await readArtistCardMedia(database, [rows[0].id]);
  return mapArtistRow(rows[0], artistMedia.get(rows[0].id));
}

export async function listPersistedVisibleCategories(
  database: CatalogDatabase,
): Promise<PublicCategory[]> {
  const [categoryRows, productRows] = await Promise.all([
    database
      .select({
        id: categories.id,
        slug: categories.slug,
        name: categories.name,
        description: categories.description,
        parentId: categories.parentId,
        displayOrder: categories.displayOrder,
      })
      .from(categories)
      .orderBy(asc(categories.displayOrder), asc(categories.name)),
    database
      .select({
        categoryId: productCategories.categoryId,
        productId: products.id,
      })
      .from(productCategories)
      .innerJoin(products, eq(productCategories.productId, products.id))
      .innerJoin(artists, eq(products.artistId, artists.id))
      .where(storefrontVisibleProduct),
  ]);

  const byId = new Map(categoryRows.map((category) => [category.id, category]));
  const directProducts = new Map<string, Set<string>>();
  for (const row of productRows) {
    const productsForCategory = directProducts.get(row.categoryId) ?? new Set();
    productsForCategory.add(row.productId);
    directProducts.set(row.categoryId, productsForCategory);
  }

  const subtreeProducts = new Map<string, Set<string>>();
  const collectProducts = (
    categoryId: string,
    visited = new Set<string>(),
  ): Set<string> => {
    if (subtreeProducts.has(categoryId)) {
      return subtreeProducts.get(categoryId) ?? new Set();
    }
    if (visited.has(categoryId)) return new Set();
    const nextVisited = new Set(visited).add(categoryId);
    const collected = new Set(directProducts.get(categoryId) ?? []);
    for (const child of categoryRows) {
      if (child.parentId === categoryId) {
        for (const productId of collectProducts(child.id, nextVisited)) {
          collected.add(productId);
        }
      }
    }
    subtreeProducts.set(categoryId, collected);
    return collected;
  };

  return categoryRows.map((category) => ({
    id: category.id,
    slug: category.slug,
    name: category.name,
    description: category.description,
    parentId: category.parentId,
    parentSlug: category.parentId
      ? (byId.get(category.parentId)?.slug ?? null)
      : null,
    productCount: collectProducts(category.id).size,
  }));
}

export async function listPersistedSitemapPaths(database: CatalogDatabase) {
  const [artistsInStorefront, visibleCategories, publishedProducts] =
    await Promise.all([
      database
        .select({ id: artists.id })
        .from(artists)
        .where(eq(artists.isActive, true))
        .orderBy(asc(artists.id)),
      listPersistedVisibleCategories(database),
      database
        .select({ slug: products.slug })
        .from(products)
        .innerJoin(artists, eq(products.artistId, artists.id))
        .where(storefrontVisibleProduct)
        .orderBy(asc(products.slug)),
    ]);

  return [
    ...artistsInStorefront.map(({ id }) => catalogSeoPath("artistas", id)),
    ...visibleCategories.map(({ slug }) => catalogSeoPath("categorias", slug)),
    ...publishedProducts.map(({ slug }) => catalogSeoPath("produtos", slug)),
  ];
}

export async function getPersistedVisibleCategoryBySlug(
  database: CatalogDatabase,
  slug: string,
): Promise<PublicCategory | null> {
  const visible = await listPersistedVisibleCategories(database);
  return visible.find((category) => category.slug === slug) ?? null;
}

export async function getPersistedProductPreviewById(
  database: CatalogDatabase,
  productId: string,
): Promise<AdminProductPreview | null> {
  if (!UUID_PATTERN.test(productId)) return null;
  const selection = publicProductSelection();
  const rows = await database
    .select({
      id: products.id,
      slug: products.slug,
      name: products.name,
      description: products.description,
      material: products.material,
      productionTechnique: products.productionTechnique,
      characteristics: products.characteristics,
      publicationStatus: products.publicationStatus,
      validatedPriceInCents: validatedPublicPrice,
      artistId: artists.id,
      artistName: artists.artisticName,
      artistBiography: selection.artistBiography,
      artistActive: artists.isActive,
      categoryRows: selection.categoryRows,
      primaryImageAlt: selection.primaryImageAlt,
      availableQuantity: availableProductQuantity,
    })
    .from(products)
    .innerJoin(artists, eq(products.artistId, artists.id))
    .where(eq(products.id, productId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;

  const simpleProduct = Boolean(readSimpleProductMode(row.characteristics));
  const { hasPrimaryImage, ...relations } = await readProductRelations(
    database,
    row.id,
    row.validatedPriceInCents,
    "admin",
    simpleProduct,
  );
  const blockers: string[] = [];
  if (!row.artistActive) blockers.push("O artista está inativo.");
  if (!row.description?.trim()) blockers.push("A descrição está ausente.");
  if (!row.material?.trim() || !row.productionTechnique?.trim()) {
    blockers.push("Material ou técnica de produção estão ausentes.");
  }
  if (row.categoryRows.length === 0) {
    blockers.push("Nenhuma categoria foi vinculada.");
  }
  if (!hasPrimaryImage) blockers.push("Não existe imagem principal.");

  const [previewPrimaryMedia, defaultVariation] = [
    await readPrimaryProductMedia(database, [row.id]),
    relations.variations.find((variation) => variation.isDefault),
  ];
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortDescription: shortDescription(row.description),
    description: row.description ?? "",
    material: row.material ?? "",
    productionTechnique: row.productionTechnique ?? "",
    characteristics: productAttributes(row.characteristics),
    simpleProduct,
    priceInCents: row.validatedPriceInCents,
    artist: {
      id: row.artistId,
      pathSegment: row.artistId,
      name: row.artistName,
      brandName: readArtistBiography(row.artistBiography).brandName,
    },
    categories: row.categoryRows,
    image: {
      src: previewPrimaryMedia.get(row.id)
        ? `/media/admin/${previewPrimaryMedia.get(row.id)?.assetId}/card`
        : null,
      alt:
        previewPrimaryMedia.get(row.id)?.alt ??
        row.primaryImageAlt ??
        `Imagem de ${row.name} ainda não disponível`,
    },
    availableQuantity: row.availableQuantity,
    defaultVariation: defaultVariation
      ? {
          id: defaultVariation.id,
          availableQuantity: defaultVariation.availableQuantity,
        }
      : null,
    source: "persisted-local",
    publicationStatus: row.publicationStatus,
    publicationBlockers: blockers,
    ...relations,
  };
}
