import "server-only";

import { and, asc, count, eq, sql } from "drizzle-orm";

import { artists } from "@/db/schema/artists";
import { products } from "@/db/schema/catalog";
import type { MediaVariantKind } from "@/db/schema/enums";
import {
  artistImages,
  mediaAssets,
  mediaVariants,
  productImages,
  productMediaLinks,
} from "@/db/schema/media";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import {
  MEDIA_LOCAL_CAPACITY_BYTES,
  MediaOperationError,
  type MediaTarget,
} from "@/lib/media/types";
import type { ReviewMedia } from "@/lib/server/admin/catalog-review";
import {
  assertConfiguredRailwayDatabase,
  database,
} from "@/lib/server/database";

type MediaReader = Pick<typeof database, "execute" | "select">;

function schemaPending(cause?: unknown): never {
  throw new MediaOperationError(
    "MEDIA_SCHEMA_PENDING",
    "A migration 0003 de mídia ainda não foi autorizada neste banco.",
    503,
    cause === undefined ? undefined : { cause },
  );
}

export async function isMediaSchemaReady(
  reader: Pick<MediaReader, "execute"> = database,
): Promise<boolean> {
  const rows = await reader.execute<{ ready: boolean }>(
    sql`SELECT to_regclass('public.media_assets') IS NOT NULL AS ready`,
  );
  return rows[0]?.ready === true;
}

async function isArtistLogoSchemaReady(): Promise<boolean> {
  const [row] = await database.execute<{ ready: boolean }>(sql`
    SELECT EXISTS (
      SELECT FROM pg_enum
      WHERE enumtypid = to_regtype('public.artist_image_role') AND enumlabel = 'logo'
    ) AND EXISTS (
      SELECT FROM pg_enum
      WHERE enumtypid = to_regtype('public.media_variant_kind') AND enumlabel = 'artist_logo'
    ) AS ready
  `);
  return row?.ready === true;
}

export async function assertMediaSchemaReady(
  reader: Pick<MediaReader, "execute"> = database,
): Promise<void> {
  if (!(await isMediaSchemaReady(reader))) schemaPending();
}

export async function findIdempotentAsset(
  actorUserId: string,
  idempotencyKey: string,
) {
  await assertMediaSchemaReady();
  const rows = await database
    .select({ id: mediaAssets.id, status: mediaAssets.status })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.createdByUserId, actorUserId),
        eq(mediaAssets.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function assertMediaTarget(
  target: MediaTarget,
  projectedBytes: number,
): Promise<void> {
  const rows =
    target.type === "product"
      ? await database
          .select({ id: products.id })
          .from(products)
          .where(eq(products.id, target.id))
          .limit(1)
      : await database
          .select({ id: artists.id })
          .from(artists)
          .where(eq(artists.id, target.id))
          .limit(1);
  if (!rows[0]) {
    throw new MediaOperationError(
      "TARGET_NOT_FOUND",
      "O registro de destino não existe.",
      404,
    );
  }
  if (
    target.type === "artist" &&
    target.role === "logo" &&
    !(await isArtistLogoSchemaReady())
  ) {
    throw new MediaOperationError(
      "ARTIST_LOGO_SCHEMA_PENDING",
      "O upload de logo depende da migração 0024.",
      503,
    );
  }
  if (target.type === "product") {
    const totals = await database
      .select({ total: count() })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.productId, target.id),
          sql`${mediaAssets.status} IN ('pending', 'ready')`,
        ),
      );
    if ((totals[0]?.total ?? 0) >= 12) {
      throw new MediaOperationError(
        "IMAGE_LIMIT_REACHED",
        "Cada produto pode ter no máximo 12 imagens ativas.",
      );
    }
  }
  if (process.env.MEDIA_STORAGE_MODE === "local-s3") {
    const totals = await database.execute<{ total: number }>(sql`
      SELECT (
        coalesce((SELECT sum(original_size_bytes) FROM media_assets), 0)
        + coalesce((SELECT sum(size_bytes) FROM media_variants), 0)
      )::bigint AS total
    `);
    if (
      Number(totals[0]?.total ?? 0) + projectedBytes >
      MEDIA_LOCAL_CAPACITY_BYTES
    ) {
      throw new MediaOperationError(
        "LOCAL_CAPACITY_REACHED",
        "O armazenamento local atingiu o limite de 2 GiB.",
        507,
      );
    }
  }
}

export async function reserveMediaAsset(input: {
  id: string;
  target: MediaTarget;
  actorUserId: string;
  idempotencyKey: string;
  originalKey: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
  width: number;
  height: number;
  sha256: string;
}) {
  try {
    await database.insert(mediaAssets).values({
      id: input.id,
      productId: input.target.type === "product" ? input.target.id : null,
      artistId: input.target.type === "artist" ? input.target.id : null,
      status: "pending",
      originalObjectKey: input.originalKey,
      originalContentType: input.contentType,
      originalSizeBytes: input.sizeBytes,
      originalWidth: input.width,
      originalHeight: input.height,
      originalSha256: input.sha256,
      idempotencyKey: input.idempotencyKey,
      createdByUserId: input.actorUserId,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "42P01"
    ) {
      schemaPending(error);
    }
    throw error;
  }
}

export async function markMediaFailed(
  assetId: string,
  failureCode: string,
): Promise<void> {
  await database
    .update(mediaAssets)
    .set({ status: "failed", failureCode: failureCode.slice(0, 80) })
    .where(eq(mediaAssets.id, assetId));
}

export async function finalizeMediaAsset(input: {
  assetId: string;
  target: MediaTarget;
  altText: string;
  isPrimary: boolean;
  productImageId?: string;
  variantRows: Array<{
    kind: MediaVariantKind;
    objectKey: string;
    contentType: "image/webp";
    sizeBytes: number;
    width: number;
    height: number;
    sha256: string;
  }>;
}) {
  try {
    return await database.transaction(
      async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.target.type}:${input.target.id}`}, 0))`,
        );
        await tx.insert(mediaVariants).values(
          input.variantRows.map((variant) => ({
            mediaAssetId: input.assetId,
            ...variant,
          })),
        );

        if (input.target.type === "product") {
          const orders = await tx
            .select({ displayOrder: productImages.displayOrder })
            .from(productImages)
            .where(eq(productImages.productId, input.target.id))
            .orderBy(asc(productImages.displayOrder));
          const displayOrder = (orders.at(-1)?.displayOrder ?? -1) + 1;
          const gallery = input.variantRows.find(
            ({ kind }) => kind === "gallery",
          );
          if (!gallery) {
            throw new MediaOperationError(
              "VARIANT_MISSING",
              "A variante de galeria não foi gerada.",
              500,
            );
          }
          if (input.isPrimary || orders.length === 0) {
            await tx
              .update(productImages)
              .set({ isPrimary: false })
              .where(eq(productImages.productId, input.target.id));
          }
          const imageRows = await tx
            .insert(productImages)
            .values({
              id: input.productImageId,
              productId: input.target.id,
              filePath: gallery.objectKey,
              altText: input.altText,
              displayOrder,
              isPrimary: input.isPrimary || orders.length === 0,
            })
            .returning({ id: productImages.id });
          const imageId = imageRows[0]?.id;
          if (!imageId) throw new Error("Product image was not created.");
          await tx.insert(productMediaLinks).values({
            productImageId: imageId,
            mediaAssetId: input.assetId,
          });
        } else {
          const existing = await tx
            .select({
              id: artistImages.id,
              mediaAssetId: artistImages.mediaAssetId,
            })
            .from(artistImages)
            .where(
              and(
                eq(artistImages.artistId, input.target.id),
                eq(artistImages.role, input.target.role),
              ),
            )
            .limit(1);
          if (existing[0]) {
            await tx
              .delete(artistImages)
              .where(eq(artistImages.id, existing[0].id));
            await tx
              .update(mediaAssets)
              .set({
                status: "delete_pending",
                retentionUntil: sql`now() + interval '7 days'`,
              })
              .where(eq(mediaAssets.id, existing[0].mediaAssetId));
          }
          await tx.insert(artistImages).values({
            artistId: input.target.id,
            mediaAssetId: input.assetId,
            role: input.target.role,
            altText: input.altText,
          });
          if (input.target.role === "profile") {
            const profile = input.variantRows.find(
              ({ kind }) => kind === "artist_profile",
            );
            await tx
              .update(artists)
              .set({ photoPath: profile?.objectKey ?? null })
              .where(eq(artists.id, input.target.id));
          }
        }

        await tx
          .update(mediaAssets)
          .set({ status: "ready", failureCode: null })
          .where(eq(mediaAssets.id, input.assetId));
        return { id: input.assetId, status: "ready" as const };
      },
      { isolationLevel: "serializable" },
    );
  } catch (error) {
    await database
      .update(mediaAssets)
      .set({ status: "orphaned", failureCode: "DATABASE_FINALIZE_FAILED" })
      .where(eq(mediaAssets.id, input.assetId))
      .catch(() => undefined);
    throw error;
  }
}

export async function readMediaVariant(
  input: { assetId: string; kind: string; access: "admin" | "public" },
  reader: MediaReader = database,
) {
  if (input.access === "public") await assertConfiguredRailwayDatabase();
  await assertMediaSchemaReady(reader);
  const conditions = [
    eq(mediaAssets.id, input.assetId),
    eq(mediaAssets.status, "ready"),
    sql`${mediaVariants.kind}::text = ${input.kind}`,
  ];
  if (input.access === "public") {
    const localDatabaseGuard =
      resolvePublicCatalogSource(process.env) === "persisted-local"
        ? sql`AND EXISTS (
            SELECT 1 FROM pg_database
            WHERE datname = current_database()
              AND shobj_description(oid, 'pg_database') = 'COLLAB_LOCAL_DEVELOPMENT_DATABASE'
              AND current_setting('server_version_num')::integer BETWEEN 180000 AND 189999
          )`
        : sql.empty();
    conditions.push(sql`(
      EXISTS (
        SELECT 1
        FROM product_media_links public_link
        JOIN product_images public_image ON public_image.id = public_link.product_image_id
        JOIN products public_product ON public_product.id = public_image.product_id
        JOIN artists product_artist ON product_artist.id = public_product.artist_id
        WHERE public_link.media_asset_id = media_assets.id
          AND media_assets.product_id = public_product.id
          AND public_product.publication_status = 'published'
          AND public_product.published_at IS NOT NULL
          AND product_artist.is_active = true
          ${localDatabaseGuard}
          AND media_variants.kind IN ('card', 'gallery', 'large')
      ) OR EXISTS (
        SELECT 1
        FROM artist_images public_artist_image
        JOIN artists public_artist ON public_artist.id = public_artist_image.artist_id
        WHERE public_artist_image.media_asset_id = media_assets.id
          AND media_assets.artist_id = public_artist.id
          AND public_artist.is_active = true
          AND media_variants.kind::text = CASE public_artist_image.role::text
            WHEN 'profile' THEN 'artist_profile'
            WHEN 'presentation' THEN 'presentation'
            WHEN 'logo' THEN 'artist_logo'
          END
      )
    )`);
  }
  const rows = await reader
    .select({
      objectKey: mediaVariants.objectKey,
      contentType: mediaVariants.contentType,
      width: mediaVariants.width,
      height: mediaVariants.height,
      sizeBytes: mediaVariants.sizeBytes,
      sha256: mediaVariants.sha256,
    })
    .from(mediaVariants)
    .innerJoin(mediaAssets, eq(mediaVariants.mediaAssetId, mediaAssets.id))
    .where(and(...conditions))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateProductMedia(input: {
  assetId: string;
  altText?: string;
  makePrimary?: boolean;
  direction?: "up" | "down";
}) {
  return database.transaction(async (tx) => {
    const [target] = await tx
      .select({ productId: productImages.productId })
      .from(productMediaLinks)
      .innerJoin(
        productImages,
        eq(productMediaLinks.productImageId, productImages.id),
      )
      .where(eq(productMediaLinks.mediaAssetId, input.assetId));
    if (!target) {
      throw new MediaOperationError(
        "MEDIA_NOT_FOUND",
        "Imagem não encontrada.",
        404,
      );
    }
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`product:${target.productId}`}, 0))`,
    );
    const rows = await tx
      .select({ image: productImages })
      .from(productMediaLinks)
      .innerJoin(
        productImages,
        eq(productMediaLinks.productImageId, productImages.id),
      )
      .where(eq(productMediaLinks.mediaAssetId, input.assetId))
      .limit(1);
    const current = rows[0]?.image;
    if (!current) {
      throw new MediaOperationError(
        "MEDIA_NOT_FOUND",
        "Imagem não encontrada.",
        404,
      );
    }
    if (input.altText) {
      await tx
        .update(productImages)
        .set({ altText: input.altText })
        .where(eq(productImages.id, current.id));
    }
    if (input.makePrimary) {
      await tx
        .update(productImages)
        .set({ isPrimary: false })
        .where(eq(productImages.productId, current.productId));
      await tx
        .update(productImages)
        .set({ isPrimary: true })
        .where(eq(productImages.id, current.id));
    }
    if (input.direction) {
      const neighbor = await tx
        .select({ id: productImages.id, order: productImages.displayOrder })
        .from(productMediaLinks)
        .innerJoin(
          productImages,
          eq(productMediaLinks.productImageId, productImages.id),
        )
        .where(
          and(
            eq(productImages.productId, current.productId),
            input.direction === "up"
              ? sql`${productImages.displayOrder} < ${current.displayOrder}`
              : sql`${productImages.displayOrder} > ${current.displayOrder}`,
          ),
        )
        .orderBy(
          input.direction === "up"
            ? sql`${productImages.displayOrder} DESC`
            : asc(productImages.displayOrder),
        )
        .limit(1);
      if (neighbor[0]) {
        await tx
          .update(productImages)
          .set({ displayOrder: 2_000_000_000 })
          .where(eq(productImages.id, current.id));
        await tx
          .update(productImages)
          .set({ displayOrder: current.displayOrder })
          .where(eq(productImages.id, neighbor[0].id));
        await tx
          .update(productImages)
          .set({ displayOrder: neighbor[0].order })
          .where(eq(productImages.id, current.id));
      }
    }
    return listAdminProductMedia(target.productId, tx);
  });
}

export async function unlinkMediaAsset(assetId: string): Promise<void> {
  await database.transaction(async (tx) => {
    const productLinks = await tx
      .select({ imageId: productMediaLinks.productImageId })
      .from(productMediaLinks)
      .where(eq(productMediaLinks.mediaAssetId, assetId))
      .limit(1);
    const artistLinks = await tx
      .select({
        id: artistImages.id,
        artistId: artistImages.artistId,
        role: artistImages.role,
      })
      .from(artistImages)
      .where(eq(artistImages.mediaAssetId, assetId))
      .limit(1);
    if (productLinks[0]) {
      await tx
        .delete(productImages)
        .where(eq(productImages.id, productLinks[0].imageId));
    } else if (artistLinks[0]) {
      await tx
        .delete(artistImages)
        .where(eq(artistImages.id, artistLinks[0].id));
      if (artistLinks[0].role === "profile") {
        await tx
          .update(artists)
          .set({ photoPath: null })
          .where(eq(artists.id, artistLinks[0].artistId));
      }
    } else {
      throw new MediaOperationError(
        "MEDIA_NOT_FOUND",
        "Imagem não encontrada.",
        404,
      );
    }
    await tx
      .update(mediaAssets)
      .set({
        status: "delete_pending",
        retentionUntil: sql`now() + interval '7 days'`,
      })
      .where(eq(mediaAssets.id, assetId));
  });
}

export async function listAdminProductMedia(
  productId: string,
  reader: MediaReader = database,
) {
  if (!(await isMediaSchemaReady(reader))) {
    return { schemaReady: false, items: [] };
  }
  const items = await reader.execute<ReviewMedia>(sql`
    SELECT a.id AS "assetId", i.id AS "imageId",
      coalesce(i.alt_text, 'Foto armazenada') AS "altText",
      i.display_order AS "displayOrder", coalesce(i.is_primary, false) AS "isPrimary",
      a.status::text, l.product_image_id IS NOT NULL AS linked
    FROM public.media_assets a
    JOIN public.media_variants g ON g.media_asset_id = a.id AND g.kind = 'gallery'
    LEFT JOIN public.product_media_links l ON l.media_asset_id = a.id
    LEFT JOIN LATERAL (
      SELECT p.id, p.alt_text, p.display_order, p.is_primary
      FROM public.product_images p
      WHERE p.product_id = a.product_id AND (
        p.id = l.product_image_id OR
        (l.product_image_id IS NULL AND p.file_path = g.object_key AND
          NOT EXISTS (SELECT FROM public.product_media_links other WHERE other.product_image_id = p.id))
      )
      ORDER BY p.id
      LIMIT 1
    ) i ON true
    WHERE a.product_id = ${productId}::uuid AND a.status = 'ready'
    ORDER BY (l.product_image_id IS NOT NULL AND i.is_primary IS TRUE) DESC,
      (l.product_image_id IS NOT NULL) DESC, i.display_order NULLS LAST, a.id
  `);
  return { schemaReady: true, items };
}

export async function setProductMediaAssociation(
  input: {
    assetId: string;
    productId: string;
    linked: boolean;
    additionalAssetIds?: string[];
  },
  writer: Pick<typeof database, "transaction"> = database,
) {
  return writer.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`product:${input.productId}`}, 0))`,
    );
    const [product] = await tx
      .select({ status: products.publicationStatus })
      .from(products)
      .where(eq(products.id, input.productId))
      .for("update");
    if (!product)
      throw new MediaOperationError(
        "INVALID_TARGET",
        "Produto não encontrado.",
        404,
      );
    if (product.status === "published") {
      throw new MediaOperationError(
        "PRODUCT_PUBLISHED",
        "Mova o produto para rascunho antes de alterar os vínculos da galeria.",
        409,
      );
    }
    for (const assetId of new Set([
      input.assetId,
      ...(input.additionalAssetIds ?? []),
    ])) {
      const [asset] = await tx
        .select({ id: mediaAssets.id })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, assetId),
            eq(mediaAssets.productId, input.productId),
            eq(mediaAssets.status, "ready"),
          ),
        )
        .for("update");
      if (!asset)
        throw new MediaOperationError(
          "MEDIA_NOT_FOUND",
          "Foto pronta deste produto não encontrada.",
          404,
        );
      const [current] = await tx
        .select({ image: productImages })
        .from(productMediaLinks)
        .innerJoin(
          productImages,
          eq(productImages.id, productMediaLinks.productImageId),
        )
        .where(
          and(
            eq(productMediaLinks.mediaAssetId, assetId),
            eq(productImages.productId, input.productId),
          ),
        );
      if (Boolean(current) === input.linked) continue;
      if (current) {
        await tx
          .delete(productMediaLinks)
          .where(eq(productMediaLinks.productImageId, current.image.id));
        if (current.image.isPrimary)
          await tx
            .update(productImages)
            .set({ isPrimary: false })
            .where(eq(productImages.id, current.image.id));
        continue;
      }
      const variants = await tx
        .select({ kind: mediaVariants.kind, key: mediaVariants.objectKey })
        .from(mediaVariants)
        .where(eq(mediaVariants.mediaAssetId, assetId));
      const gallery = variants.find((v) => v.kind === "gallery");
      if (
        !gallery?.key.startsWith("private/") ||
        !variants.some((v) => v.kind === "card") ||
        !variants.some((v) => v.kind === "large")
      ) {
        throw new MediaOperationError(
          "VARIANT_MISSING",
          "A foto não possui todas as apresentações prontas.",
          409,
        );
      }
      const [previous] = await tx
        .select({ id: productImages.id })
        .from(productImages)
        .leftJoin(
          productMediaLinks,
          eq(productMediaLinks.productImageId, productImages.id),
        )
        .where(
          and(
            eq(productImages.productId, input.productId),
            eq(productImages.filePath, gallery.key),
            sql`${productMediaLinks.productImageId} IS NULL`,
          ),
        )
        .orderBy(asc(productImages.displayOrder))
        .limit(1);
      const existing = await tx
        .select({
          order: productImages.displayOrder,
          primary: productImages.isPrimary,
          linked: productMediaLinks.mediaAssetId,
        })
        .from(productImages)
        .leftJoin(
          productMediaLinks,
          eq(productMediaLinks.productImageId, productImages.id),
        )
        .where(eq(productImages.productId, input.productId))
        .orderBy(asc(productImages.displayOrder));
      const hasCover = existing.some((row) => row.primary && row.linked);
      let imageId = previous?.id;
      if (!imageId) {
        const [created] = await tx
          .insert(productImages)
          .values({
            productId: input.productId,
            filePath: gallery.key,
            altText: "Foto armazenada",
            displayOrder: (existing.at(-1)?.order ?? -1) + 1,
          })
          .returning({ id: productImages.id });
        imageId = created?.id;
      }
      if (!imageId) throw new Error("Vínculo de imagem não criado.");
      if (!hasCover) {
        await tx
          .update(productImages)
          .set({ isPrimary: false })
          .where(
            and(
              eq(productImages.productId, input.productId),
              eq(productImages.isPrimary, true),
            ),
          );
        await tx
          .update(productImages)
          .set({ isPrimary: true })
          .where(eq(productImages.id, imageId));
      }
      await tx
        .insert(productMediaLinks)
        .values({ productImageId: imageId, mediaAssetId: assetId });
    }
    return listAdminProductMedia(input.productId, tx);
  });
}

export async function listAdminArtistMedia(artistId: string) {
  if (!(await isMediaSchemaReady())) {
    return { schemaReady: false, logoReady: false, items: [] };
  }
  const [items, logoReady] = await Promise.all([
    database
      .select({
        assetId: mediaAssets.id,
        imageId: artistImages.id,
        altText: artistImages.altText,
        role: artistImages.role,
        status: mediaAssets.status,
      })
      .from(artistImages)
      .innerJoin(mediaAssets, eq(mediaAssets.id, artistImages.mediaAssetId))
      .where(eq(artistImages.artistId, artistId))
      .orderBy(asc(artistImages.role)),
    isArtistLogoSchemaReady(),
  ]);
  return { schemaReady: true, logoReady, items };
}
