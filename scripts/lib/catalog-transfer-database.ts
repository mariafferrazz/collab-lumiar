import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type ReservedSql, type TransactionSql } from "postgres";

import * as schema from "@/db/schema";
import type { ArtistImageRole } from "@/db/schema/enums";
import { isUuid } from "@/lib/admin/validation";
import { AUTH_ROLES } from "@/lib/auth/permissions";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import { CURRENT_PRICING_VERSION } from "@/lib/financial/calculation";
import { validateAndProcessMedia } from "@/lib/server/media/processing";
import { getVerifiedPrivateMediaBytes } from "@/lib/server/media/storage";
import {
  CATALOG_FORMAT,
  CATALOG_LOCK,
  type CatalogBundle,
  CatalogTransferError,
  catalogColumns,
  catalogKeys,
  catalogTables,
  type ImageEntry,
  imageExtensions,
  imageFile,
  parseCatalogBundle,
  quoteCatalogIdentifier,
  readCatalogRows,
  readVerifiedCatalogImage,
} from "./catalog-transfer";
import {
  PRODUCTION,
  productionTarget,
  verifyProductionDatabase,
} from "./production-target";

type SourceImage = {
  id: string;
  targetType: "artist" | "product";
  ownerId: string;
  role: ArtistImageRole | null;
  sourceProductImageId: string | null;
  contentType: ImageEntry["contentType"];
  objectKey: string;
  sha256: string;
  altText: string;
  order: number;
  primary: boolean;
};

async function readImages(tx: TransactionSql): Promise<SourceImage[]> {
  const [invalid] = await tx<{ found: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM public.product_images p
      LEFT JOIN public.product_media_links l ON l.product_image_id = p.id
      LEFT JOIN public.media_assets m ON m.id = l.media_asset_id
      WHERE m.id IS NULL OR m.status <> 'ready' OR m.product_id IS DISTINCT FROM p.product_id
      UNION ALL
      SELECT 1 FROM public.artist_images i
      LEFT JOIN public.media_assets m ON m.id = i.media_asset_id
      WHERE m.id IS NULL OR m.status <> 'ready' OR m.artist_id IS DISTINCT FROM i.artist_id
      UNION ALL
      SELECT 1 FROM public.artists a
      WHERE a.photo_path IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.artist_images i WHERE i.artist_id = a.id AND i.role = 'profile'
      )
    ) AS found
  `;
  if (invalid?.found !== false) {
    throw new CatalogTransferError(
      "Há mídia legada, incompleta ou sem original verificável. Resolva a referência antes de exportar.",
    );
  }
  return tx<SourceImage[]>`
    SELECT m.id, 'product' AS "targetType", p.product_id AS "ownerId", NULL AS role,
      p.id AS "sourceProductImageId",
      m.original_content_type AS "contentType", m.original_object_key AS "objectKey",
      btrim(m.original_sha256) AS sha256, p.alt_text AS "altText",
      p.display_order AS "order", p.is_primary AS "primary"
    FROM public.product_images p
    JOIN public.product_media_links l ON l.product_image_id = p.id
    JOIN public.media_assets m ON m.id = l.media_asset_id
    UNION ALL
    SELECT m.id, 'artist' AS "targetType", i.artist_id AS "ownerId", i.role::text, NULL::uuid,
      m.original_content_type, m.original_object_key, btrim(m.original_sha256), i.alt_text,
      0 AS "order", false AS "primary"
    FROM public.artist_images i JOIN public.media_assets m ON m.id = i.media_asset_id
    ORDER BY "targetType", "ownerId", "order", id
  `;
}

function scopeArtistDrafts(
  rows: CatalogBundle["rows"],
  artistId: string,
): CatalogBundle["rows"] {
  const artists = rows.artists.filter((row) => row.id === artistId);
  if (artists.length !== 1)
    throw new CatalogTransferError("Artista do lote não encontrado.");
  const owned = rows.products.filter(
    (row) =>
      row.artist_id === artistId && row.publication_status !== "archived",
  );
  const productIds = new Set(owned.map((row) => row.id));
  const product_categories = rows.product_categories.filter((row) =>
    productIds.has(row.product_id),
  );
  const categoriesById = new Map(rows.categories.map((row) => [row.id, row]));
  const categoryIds = new Set<unknown>();
  for (const link of product_categories) {
    let id = link.category_id;
    while (id && !categoryIds.has(id)) {
      categoryIds.add(id);
      id = categoriesById.get(id)?.parent_id;
    }
  }
  const product_financial_costs = rows.product_financial_costs.filter((row) =>
    productIds.has(row.product_id),
  );
  const costIds = new Set(product_financial_costs.map((row) => row.id));
  const policies = new Set(product_financial_costs.map((row) => row.policy_id));
  const product_pricing_scenarios = rows.product_pricing_scenarios.filter(
    (row) => costIds.has(row.cost_id),
  );
  const charges = new Set(
    product_pricing_scenarios.flatMap((row) => [
      row.payment_fee_rule_id,
      row.tax_rule_id,
    ]),
  );
  return {
    artists,
    categories: rows.categories.filter((row) => categoryIds.has(row.id)),
    products: owned.map((row) => ({
      ...row,
      publication_status: "draft",
      published_at: null,
    })),
    product_categories,
    product_variations: rows.product_variations.filter((row) =>
      productIds.has(row.product_id),
    ),
    shipping_profiles: rows.shipping_profiles.filter((row) =>
      productIds.has(row.product_id),
    ),
    financial_pricing_policies: rows.financial_pricing_policies.filter((row) =>
      policies.has(row.id),
    ),
    financial_charge_rules: rows.financial_charge_rules.filter((row) =>
      charges.has(row.id),
    ),
    product_financial_costs,
    product_pricing_scenarios,
  };
}

export async function exportLocalCatalog(
  directory: string,
  artistId?: string,
  storefront = false,
) {
  if (
    resolvePublicCatalogSource(process.env) !== "persisted-local" ||
    process.env.MEDIA_STORAGE_MODE !== "local-s3"
  ) {
    throw new CatalogTransferError(
      "A exportação aceita apenas catálogo persistido local e mídia local protegida.",
    );
  }
  if (storefront) {
    const connection = new URL(process.env.DATABASE_URL ?? "");
    if (
      connection.hostname !== "127.0.0.1" ||
      connection.port !== "55432" ||
      connection.username !== "collab_local_admin" ||
      connection.pathname !== "/collab_local_admin"
    ) {
      throw new CatalogTransferError(
        "A promoção exige o PostgreSQL local protegido em 127.0.0.1:55432.",
      );
    }
  }
  const client = postgres(process.env.DATABASE_URL ?? "", {
    max: 1,
    onnotice: () => undefined,
  });
  try {
    return await client.begin(
      "isolation level repeatable read read only",
      async (tx) => {
        const [origin] = await tx<{ valid: boolean }[]>`
        SELECT current_database() = 'collab_local_admin' AND current_user = 'collab_local_admin'
          AND current_setting('server_version_num')::int / 10000 = 18
          AND current_setting('transaction_read_only') = 'on'
          AND shobj_description(oid, 'pg_database') = 'COLLAB_LOCAL_DEVELOPMENT_DATABASE' AS valid
        FROM pg_database WHERE datname = current_database()
      `;
        if (origin?.valid !== true)
          throw new CatalogTransferError(
            "Identidade do banco local divergente.",
          );
        const [inventory] = await tx<
          { reservations: boolean; tiktok: boolean; policy: boolean }[]
        >`
        SELECT to_regclass('public.stock_reservations') IS NOT NULL AS reservations,
          to_regclass('public.tiktok_stock_allocations') IS NOT NULL AS tiktok,
          to_regclass('public.stock_channel_policies') IS NOT NULL AS policy
      `;
        if (!storefront && !inventory?.reservations) {
          throw new CatalogTransferError(
            "O esquema local não permite conferir reservas de estoque.",
          );
        }
        const [reserved] = storefront
          ? [{ held: false }]
          : await tx<{ held: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM public.stock_reservations WHERE status = 'active') AS held
      `;
        const [tiktok] =
          !storefront && inventory?.tiktok
            ? await tx<{ held: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM public.tiktok_stock_allocations WHERE held_quantity <> 0) AS held
          `
            : [{ held: false }];
        const [policy] =
          !storefront && inventory?.policy
            ? await tx<{ held: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM public.stock_channel_policies WHERE exclusive_channel = 'tiktok_shop') AS held
          `
            : [{ held: false }];
        if (
          reserved?.held !== false ||
          tiktok?.held !== false ||
          policy?.held !== false
        ) {
          throw new CatalogTransferError(
            "Concilie reservas ou alocações TikTok antes de transferir o estoque.",
          );
        }
        const catalog = await readCatalogRows(tx);
        const rows = artistId ? scopeArtistDrafts(catalog, artistId) : catalog;
        if (storefront) {
          rows.shipping_profiles = [];
          rows.financial_pricing_policies = [];
          rows.financial_charge_rules = [];
          rows.product_financial_costs = [];
          rows.product_pricing_scenarios = [];
          rows.products = rows.products.map((row) => ({
            ...row,
            price_in_cents: 0,
          }));
          rows.product_variations = rows.product_variations.map((row) => ({
            ...row,
            available_quantity: 0,
            specific_price_in_cents: null,
          }));
        }
        const productIds = new Set(rows.products.map((row) => row.id));
        const origins = (await readImages(tx)).filter(
          (image) =>
            !artistId ||
            (image.targetType === "artist"
              ? image.ownerId === artistId
              : productIds.has(image.ownerId)),
        );
        const images: ImageEntry[] = origins.map((image) => ({
          id: image.id,
          ...(image.sourceProductImageId
            ? { sourceProductImageId: image.sourceProductImageId }
            : {}),
          target:
            image.targetType === "product"
              ? { type: "product", id: image.ownerId }
              : {
                  type: "artist",
                  id: image.ownerId,
                  role: image.role as ArtistImageRole,
                },
          contentType: image.contentType,
          sha256: image.sha256,
          altText: image.altText,
          order: image.order,
          primary: image.primary,
        }));
        const bundle = parseCatalogBundle(
          {
            format: CATALOG_FORMAT,
            pricing: CURRENT_PRICING_VERSION,
            rows,
            images,
          },
          storefront,
        );
        await mkdir(directory, { mode: 0o700 });
        await mkdir(path.join(directory, "images"), { mode: 0o700 });
        for (const [index, image] of images.entries()) {
          const original = origins[index];
          if (!original?.objectKey.startsWith("private/")) {
            throw new CatalogTransferError(
              "A origem da mídia não é um objeto privado.",
            );
          }
          const bytes = await getVerifiedPrivateMediaBytes(
            original.objectKey,
            image.sha256,
          );
          await writeFile(imageFile(directory, image), bytes, {
            flag: "wx",
            mode: 0o600,
          });
        }
        return bundle;
      },
    );
  } finally {
    await client.end({ timeout: 5 });
  }
}

export async function stageCatalogRows(
  tx: TransactionSql,
  bundle: CatalogBundle,
  actor: string,
) {
  for (const table of catalogTables) {
    const rows = bundle.rows[table];
    if (!rows.length) continue;
    const publication = table === "products";
    const approval =
      table === "financial_pricing_policies" ||
      table === "financial_charge_rules";
    const validation = table === "product_pricing_scenarios";
    const actorField = approval
      ? "approved_by_user_id"
      : "validated_by_user_id";
    const timeField = approval ? "approved_at" : "validated_at";
    const columns = catalogColumns(table);
    const extra = approval || validation ? [actorField, timeField] : [];
    const writeColumns = [...columns, ...extra]
      .map(quoteCatalogIdentifier)
      .join(", ");
    const keys = catalogKeys(table);
    const conflict = keys.map(quoteCatalogIdentifier).join(", ");
    const model = `public.${quoteCatalogIdentifier(table)}`;
    const incoming = rows.map((row) => {
      const approved = row.status === (approval ? "approved" : "validated");
      return extra.length
        ? {
            ...row,
            [actorField]: approved ? actor : null,
            [timeField]: approved ? new Date().toISOString() : null,
          }
        : row;
    });
    const forInsert = publication
      ? incoming.map((row) =>
          row.publication_status === "published"
            ? { ...row, publication_status: "draft", published_at: null }
            : row,
        )
      : incoming;
    const recordset = `jsonb_populate_recordset(NULL::${model}, ($1::text)::jsonb)`;
    await tx.unsafe(
      "INSERT INTO " +
        model +
        " (" +
        writeColumns +
        ") SELECT " +
        writeColumns +
        " FROM " +
        recordset +
        " WHERE true ON CONFLICT (" +
        conflict +
        ") DO NOTHING",
      [JSON.stringify(forInsert)],
    );

    const comparable = publication
      ? columns.filter(
          (column) => !["publication_status", "published_at"].includes(column),
        )
      : columns;
    const compare = [...comparable, ...(extra.length ? [actorField] : [])].map(
      (column) => {
        const name = quoteCatalogIdentifier(column);
        return `stored.${name} IS NOT DISTINCT FROM incoming.${name}`;
      },
    );
    if (publication) {
      compare.push(
        "((stored.publication_status = incoming.publication_status AND stored.published_at IS NOT DISTINCT FROM incoming.published_at)" +
          " OR (incoming.publication_status = 'published' AND stored.publication_status = 'draft' AND stored.published_at IS NULL))",
      );
    }
    const join = keys
      .map(
        (column) =>
          "stored." +
          quoteCatalogIdentifier(column) +
          " = incoming." +
          quoteCatalogIdentifier(column),
      )
      .join(" AND ");
    const [matches] = await tx.unsafe<{ count: number }[]>(
      "SELECT count(*)::int AS count FROM " +
        model +
        " stored JOIN " +
        recordset +
        " incoming ON " +
        join +
        " WHERE " +
        compare.join(" AND "),
      [JSON.stringify(incoming)],
    );
    if (matches?.count !== rows.length) {
      throw new CatalogTransferError(
        "Conflito com dados já existentes em " +
          table +
          ". Nenhum dado existente foi sobrescrito.",
      );
    }
  }
}

function mediaKey(image: ImageEntry) {
  return `catalog-transfer-${image.id}`;
}

async function checkDestinationMedia(
  tx: TransactionSql,
  bundle: CatalogBundle,
  actor: string,
  complete: boolean,
) {
  const products = bundle.rows.products.map((row) => String(row.id));
  const artists = bundle.rows.artists.map((row) => String(row.id));
  const collection = await tx<
    {
      key: string | null;
      owner: string;
      actor: string | null;
      sha256: string | null;
      target: "artist" | "product";
      role: string | null;
      sourceImageId: string | null;
      alt: string;
      sort: number;
      primary: boolean;
      ready: boolean | null;
    }[]
  >`
    SELECT m.idempotency_key AS key, p.product_id AS owner, m.created_by_user_id AS actor, btrim(m.original_sha256) AS sha256,
      'product' AS target, NULL AS role, p.id AS "sourceImageId", p.alt_text AS alt, p.display_order AS sort, p.is_primary AS "primary",
      (m.status = 'ready') AS ready
    FROM public.product_images p LEFT JOIN public.product_media_links l ON l.product_image_id = p.id
    LEFT JOIN public.media_assets m ON m.id = l.media_asset_id
    WHERE p.product_id = ANY(${products}::uuid[])
    UNION ALL
    SELECT m.idempotency_key, i.artist_id, m.created_by_user_id, btrim(m.original_sha256),
      'artist', i.role::text, NULL::uuid, i.alt_text, 0, false, (m.status = 'ready')
    FROM public.artist_images i JOIN public.media_assets m ON m.id = i.media_asset_id
    WHERE i.artist_id = ANY(${artists}::uuid[])
    ORDER BY owner, sort
  `;
  const byKey = new Map(bundle.images.map((image) => [mediaKey(image), image]));
  const lastOrder = new Map<string, number>();
  for (const stored of collection) {
    const image = byKey.get(stored.key ?? "");
    if (
      !image ||
      image.target.id !== stored.owner ||
      image.target.type !== stored.target ||
      (image.sourceProductImageId !== undefined &&
        image.sourceProductImageId !== stored.sourceImageId) ||
      (image.target.type === "artist" && image.target.role !== stored.role) ||
      image.altText.trim().replace(/\s+/gu, " ") !== stored.alt ||
      stored.sha256 !== image.sha256 ||
      stored.actor !== actor ||
      !stored.ready ||
      (image.target.type === "product" &&
        image.order <= (lastOrder.get(stored.owner) ?? -1)) ||
      (complete && image.primary !== stored.primary)
    ) {
      throw new CatalogTransferError(
        "Mídia de destino conflita com o lote. Nenhum vínculo externo será substituído.",
      );
    }
    if (image.target.type === "product")
      lastOrder.set(stored.owner, image.order);
    byKey.delete(stored.key ?? "");
  }
  if (complete && byKey.size)
    throw new CatalogTransferError(
      "O lote não tem todos os vínculos de mídia prontos.",
    );
}

async function finalizeProductStatuses(
  tx: TransactionSql,
  bundle: CatalogBundle,
  actor: string,
) {
  const withPrimary = new Set(
    bundle.images
      .filter((image) => image.target.type === "product" && image.primary)
      .map((image) => image.target.id),
  );
  const noPrimary = bundle.rows.products
    .filter((row) => !withPrimary.has(String(row.id)))
    .map((row) => String(row.id));
  if (noPrimary.length) {
    await tx`
      UPDATE public.product_images SET is_primary = false
      WHERE product_id = ANY(${noPrimary}::uuid[]) AND is_primary
    `;
  }
  await checkDestinationMedia(tx, bundle, actor, true);
  for (const row of bundle.rows.products.filter(
    (product) => product.publication_status === "published",
  )) {
    await tx`
      UPDATE public.products SET publication_status = 'published', published_at = ${String(row.published_at)}::timestamptz
      WHERE id = ${String(row.id)}::uuid AND publication_status = 'draft'
    `;
  }
  await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
}

export async function applyCatalogBundle(
  directory: string,
  bundle: CatalogBundle,
  actor: string,
) {
  const target = productionTarget(process.env);
  if (
    !isUuid(actor) ||
    process.env.MEDIA_STORAGE_MODE !== "railway-s3" ||
    process.env.MEDIA_S3_ENDPOINT?.replace(/\/$/u, "") !==
      PRODUCTION.mediaEndpoint ||
    process.env.MEDIA_S3_BUCKET !== PRODUCTION.mediaBucket ||
    process.env.MEDIA_S3_REGION !== "auto" ||
    process.env.MEDIA_S3_FORCE_PATH_STYLE !== "false"
  ) {
    throw new CatalogTransferError(
      "Informe o ADMIN de produção e as referências privadas de mídia já aprovadas.",
    );
  }
  const client = postgres(target.dsn, {
    max: 2,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  const connection = await client.reserve();
  let closeMedia: (() => Promise<void>) | undefined;
  async function verifySession(lockedClient: TransactionSql | ReservedSql) {
    const [state] = await lockedClient.unsafe<{ valid: boolean }[]>(
      "SELECT current_database() = $1 AND current_user = $2 " +
        "AND (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) " +
        "AND shobj_description(oid, 'pg_database') = $3 AS valid " +
        "FROM pg_database WHERE datname = current_database()",
      [target.databaseName, target.user, target.marker],
    );
    if (state?.valid !== true) {
      throw new CatalogTransferError(
        "A sessão de transferência não corresponde ao PostgreSQL privado de produção.",
      );
    }
  }
  try {
    await verifyProductionDatabase(drizzle({ client, schema }), target);
    await verifySession(connection);
    const [lock] = await connection<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_lock(${CATALOG_LOCK[0]}, ${CATALOG_LOCK[1]}) AS acquired
    `;
    if (!lock?.acquired)
      throw new CatalogTransferError("Outra transferência está em andamento.");
    await client.begin("isolation level serializable", async (tx) => {
      await verifySession(tx);
      const [operator] = await tx<{ valid: boolean }[]>`
        SELECT EXISTS(SELECT 1 FROM public."user" WHERE id = ${actor}::uuid AND role = ${AUTH_ROLES.admin}) AS valid
      `;
      if (!operator?.valid)
        throw new CatalogTransferError("O operador não é ADMIN de produção.");
      await checkDestinationMedia(tx, bundle, actor, false);
      const imageIds = bundle.images.flatMap((image) =>
        image.sourceProductImageId ? [image.sourceProductImageId] : [],
      );
      const [collision] = await tx.unsafe<{ found: boolean }[]>(
        "SELECT EXISTS (SELECT 1 FROM public.product_images p " +
          "LEFT JOIN public.product_media_links l ON l.product_image_id = p.id " +
          "LEFT JOIN public.media_assets m ON m.id = l.media_asset_id " +
          "WHERE p.id = ANY($1::uuid[]) AND NOT (coalesce(m.idempotency_key, '') = ANY($2::text[]))) AS found",
        [imageIds, bundle.images.map(mediaKey)],
      );
      if (collision?.found)
        throw new CatalogTransferError(
          "Um identificador de imagem já pertence a outro catálogo.",
        );
      await stageCatalogRows(tx, bundle, actor);
      await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    });
    let persistProcessedMedia:
      | typeof import("@/lib/server/media/service").persistProcessedMedia
      | undefined;
    if (bundle.images.length) {
      const { database } = await import("@/lib/server/database");
      closeMedia = () => database.$client.end({ timeout: 5 });
      ({ persistProcessedMedia } = await import("@/lib/server/media/service"));
    }
    const sortedImages = [...bundle.images].sort(
      (a, b) => a.target.id.localeCompare(b.target.id) || a.order - b.order,
    );
    for (const image of sortedImages) {
      const processed = await validateAndProcessMedia({
        bytes: await readVerifiedCatalogImage(directory, image),
        fileName: image.id + imageExtensions[image.contentType],
        declaredContentType: image.contentType,
        target: image.target,
      });
      if (!persistProcessedMedia)
        throw new Error("Serviço de mídia indisponível.");
      const uploaded = await persistProcessedMedia({
        actorUserId: actor,
        target: image.target,
        idempotencyKey: mediaKey(image),
        productImageId: image.sourceProductImageId,
        altText: image.altText,
        isPrimary: image.primary,
        processed,
      });
      if (uploaded.status !== "ready") {
        throw new CatalogTransferError(
          "Há uma mídia pendente ou com falha. Preserve os registros e revise antes de repetir.",
        );
      }
    }
    await client.begin("isolation level serializable", async (tx) => {
      await verifySession(tx);
      await finalizeProductStatuses(tx, bundle, actor);
    });
  } finally {
    await connection`SELECT pg_advisory_unlock(${CATALOG_LOCK[0]}, ${CATALOG_LOCK[1]})`.catch(
      () => undefined,
    );
    connection.release();
    await client.end({ timeout: 5 });
    await closeMedia?.();
  }
}
