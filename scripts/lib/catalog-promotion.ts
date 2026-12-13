import "server-only";

import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type TransactionSql } from "postgres";
import * as schema from "@/db/schema";
import { isUuid } from "@/lib/admin/validation";
import { AUTH_ROLES } from "@/lib/auth/permissions";
import {
  PRODUCT_MODE_KEY,
  productAttributes,
  readSimpleProductMode,
} from "@/lib/catalog/product-mode";
import { ARTIST_IMAGE_VARIANT } from "@/lib/media/types";
import { validateAndProcessMedia } from "@/lib/server/media/processing";
import { putPrivateMediaObject } from "@/lib/server/media/storage";
import {
  CATALOG_LOCK,
  type CatalogBundle,
  CatalogTransferError,
  type ImageEntry,
  imageExtensions,
  quoteCatalogIdentifier,
  readVerifiedCatalogImage,
  sha256,
} from "./catalog-transfer";
import {
  PRODUCTION,
  productionTarget,
  verifyProductionDatabase,
} from "./production-target";

type Row = Record<string, unknown>;
type Table = keyof typeof editorialColumns;
const editorialColumns = {
  artists: [
    "id",
    "artistic_name",
    "biography",
    "instagram_handle",
    "is_active",
  ],
  categories: [
    "id",
    "name",
    "slug",
    "description",
    "parent_id",
    "display_order",
  ],
  products: [
    "id",
    "name",
    "slug",
    "description",
    "artist_id",
    "material",
    "production_technique",
    "characteristics",
    "publication_status",
  ],
  product_variations: [
    "id",
    "product_id",
    "sku",
    "color",
    "size",
    "characteristics",
    "is_default",
    "is_active",
  ],
} as const;
const tables = Object.keys(editorialColumns) as Table[];
type ProductApproval = {
  id: string;
  status: "draft" | "published";
  images: string[];
};
type Approval = {
  artists: string[];
  categories: string[];
  products: ProductApproval[];
};
type ApprovedImage = ImageEntry & { linked: boolean };
type Scope = {
  rows: Record<Table, Row[]>;
  categoriesByProduct: Record<string, string[]>;
  images: ApprovedImage[];
};
type DestinationImage = {
  id: string;
  owner: string;
  order: number;
  primary: boolean;
  alt: string;
  asset: string | null;
  role?: string;
  path?: string;
};
type Asset = {
  id: string;
  owner: string;
  hash: string;
  kind: string;
  path: string;
};
type MediaPlan = {
  source: ApprovedImage;
  asset?: Asset;
  current?: DestinationImage;
};
type Diff = {
  entity: string;
  id: string;
  fields: Record<string, { before: unknown; after: unknown }>;
};

function fail(message: string): never {
  throw new CatalogTransferError(message);
}
function object(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function keys(value: Row, allowed: string[]) {
  return (
    Object.keys(value).length === allowed.length &&
    allowed.every((k) => Object.hasOwn(value, k))
  );
}
function ids(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === "string" && isUuid(entry)) &&
    new Set(value).size === value.length
  );
}

export function selectCatalogPromotion(
  bundle: CatalogBundle,
  value: unknown,
): Scope {
  if (
    !object(value) ||
    !keys(value, ["artists", "categories", "products"]) ||
    !ids(value.artists) ||
    !ids(value.categories) ||
    !Array.isArray(value.products) ||
    !value.products.every(
      (row) =>
        object(row) &&
        keys(row, ["id", "status", "images"]) &&
        typeof row.id === "string" &&
        isUuid(row.id) &&
        (row.status === "published" || row.status === "draft") &&
        ids(row.images),
    )
  ) {
    fail(
      "A aprovação deve listar IDs de artistas, categorias, produtos e fotos autorizadas.",
    );
  }
  const approval = value as Approval;
  const products = approval.products.map((row) => row.id);
  if (
    !ids(products) ||
    ![...approval.artists, ...approval.categories, ...products].length
  )
    fail("Selecione registros únicos para promover.");
  const selected = new Map(approval.products.map((row) => [row.id, row]));
  function select(table: Table, selection: string[]) {
    const rows = bundle.rows[table].filter((row) =>
      selection.includes(String(row.id)),
    );
    if (rows.length !== selection.length)
      fail(`ID selecionado fora do lote: ${table}.`);
    return rows;
  }
  const rows = {
    artists: select("artists", approval.artists),
    categories: select("categories", approval.categories),
    products: select("products", products).map((row) => ({
      ...row,
      publication_status: selected.get(String(row.id))?.status,
    })),
    product_variations: bundle.rows.product_variations.filter((row) =>
      selected.has(String(row.product_id)),
    ),
  };
  const categoriesByProduct = Object.fromEntries(
    products.map((id) => [
      id,
      bundle.rows.product_categories
        .filter((row) => row.product_id === id)
        .map((row) => String(row.category_id))
        .sort(),
    ]),
  );
  const images: ApprovedImage[] = bundle.images
    .filter((image) =>
      image.target.type === "artist"
        ? approval.artists.includes(image.target.id)
        : selected.has(image.target.id),
    )
    .map((image) => ({
      ...image,
      linked:
        image.target.type === "artist" ||
        selected
          .get(image.target.id)
          ?.images.includes(image.sourceProductImageId ?? "") === true,
    }));
  for (const request of approval.products) {
    const gallery = images.filter(
      (image) =>
        image.target.type === "product" && image.target.id === request.id,
    );
    const linked = gallery.filter((image) => image.linked);
    if (
      gallery.some((image) => !image.sourceProductImageId) ||
      linked.length !== request.images.length ||
      gallery.length > 12
    ) {
      fail(
        "Use IDs estáveis de fotos do produto e respeite o limite da galeria.",
      );
    }
    if (
      request.status === "published" &&
      (!linked.length ||
        !linked.some((image) => image.primary) ||
        !categoriesByProduct[request.id]?.length)
    ) {
      fail("A vitrine exige categoria e uma foto principal aprovada.");
    }
    if (new Set(gallery.map((image) => image.sha256)).size !== gallery.length) {
      fail("Uma mesma foto não pode ocupar duas posições do produto.");
    }
  }
  return { rows, categoriesByProduct, images };
}

function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (object(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, comparable(value[key])]),
    );
  return value ?? null;
}
function equal(left: unknown, right: unknown) {
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}
function diff(
  entity: string,
  id: string,
  before: Row | undefined,
  after: Row,
): Diff | undefined {
  const fields = Object.fromEntries(
    Object.entries(after)
      .filter(([key, value]) => !before || !equal(before[key], value))
      .map(([key, value]) => [
        key,
        { before: before?.[key] ?? null, after: value },
      ]),
  );
  return Object.keys(fields).length ? { entity, id, fields } : undefined;
}
function columns(table: Table) {
  return editorialColumns[table].map(quoteCatalogIdentifier);
}
async function readRows(tx: TransactionSql, table: Table, ids: string[]) {
  if (!ids.length) return new Map<string, Row>();
  const result = await tx.unsafe<{ row: Row }[]>(
    `SELECT to_jsonb(projected) AS row FROM (SELECT ${columns(table).join(", ")}
      FROM public.${quoteCatalogIdentifier(table)} WHERE id = ANY($1::uuid[])) projected`,
    [ids],
  );
  return new Map(result.map(({ row }) => [String(row.id), row]));
}
function publicColumns(table: Table, row: Row) {
  return Object.fromEntries(
    editorialColumns[table].map((column) => [column, row[column]]),
  );
}

export async function prepareCatalogPromotion(
  tx: TransactionSql,
  scope: Scope,
) {
  const productIds = scope.rows.products.map((row) => String(row.id));
  const artistIds = scope.rows.artists.map((row) => String(row.id));
  const changes: Diff[] = [];
  const changedRows = new Map<Table, Row[]>();
  const existingSimpleProducts = new Set<string>();
  for (const table of tables) {
    const current = await readRows(
      tx,
      table,
      scope.rows[table].map((row) => String(row.id)),
    );
    const pending: Row[] = [];
    for (const row of scope.rows[table]) {
      const id = String(row.id);
      const before = current.get(id);
      const after = publicColumns(table, row);
      if (before && (table === "products" || table === "categories")) {
        // Existing URLs are production identifiers.
        after.slug = before.slug;
      }
      if (before && table === "products") {
        const config = readSimpleProductMode(
          before.characteristics as Record<string, unknown>,
        );
        const attributes = productAttributes(
          after.characteristics as Record<string, unknown>,
        );
        if (config) existingSimpleProducts.add(id);
        // A promoção editorial não altera o tipo de venda no destino.
        after.characteristics = config
          ? { ...attributes, [PRODUCT_MODE_KEY]: config }
          : attributes;
      }
      if (before && table === "product_variations")
        after.is_active = before.is_active;
      if (
        table === "product_variations" &&
        existingSimpleProducts.has(String(after.product_id))
      ) {
        after.is_active = before?.is_active ?? false;
        after.is_default = before?.is_default ?? false;
      }
      if (
        before &&
        table === "product_variations" &&
        (before.sku !== after.sku || before.product_id !== after.product_id)
      ) {
        fail(`Código ou vínculo comercial divergente no SKU ${id}.`);
      }
      const changed = diff(table, id, before, after);
      if (changed) {
        changes.push(changed);
        pending.push(after);
      }
    }
    changedRows.set(table, pending);
  }
  const categoryLinks = await tx<{ product: string; category: string }[]>`
    SELECT product_id AS product, category_id AS category FROM public.product_categories
    WHERE product_id = ANY(${productIds}::uuid[]) ORDER BY category_id`;
  for (const [id, after] of Object.entries(scope.categoriesByProduct)) {
    const before = categoryLinks
      .filter((row) => row.product === id)
      .map((row) => row.category);
    const changed = diff(
      "product_categories",
      id,
      { categories: before },
      { categories: after },
    );
    if (changed) changes.push(changed);
  }
  // A dependency can be selected or already exist. The approval does not edit dependencies implicitly.
  const requiredArtists = [
    ...new Set(
      scope.rows.products
        .map((row) => String(row.artist_id))
        .filter((id) => !artistIds.includes(id)),
    ),
  ];
  const selectedCategories = new Set(
    scope.rows.categories.map((row) => String(row.id)),
  );
  const requiredCategories = [
    ...new Set(
      [
        ...Object.values(scope.categoriesByProduct).flat(),
        ...scope.rows.categories.flatMap((row) =>
          row.parent_id ? [String(row.parent_id)] : [],
        ),
      ].filter((id) => !selectedCategories.has(id)),
    ),
  ];
  if (
    (await readRows(tx, "artists", requiredArtists)).size !==
      requiredArtists.length ||
    (await readRows(tx, "categories", requiredCategories)).size !==
      requiredCategories.length
  ) {
    fail(
      "Inclua na aprovação artistas e categorias dependentes que ainda não existem em produção.",
    );
  }
  const productImages = await tx<DestinationImage[]>`
    SELECT i.id,i.product_id AS owner,i.display_order AS "order",i.is_primary AS "primary",i.file_path AS path,
      i.alt_text AS alt,l.media_asset_id AS asset FROM public.product_images i
    LEFT JOIN public.product_media_links l ON l.product_image_id=i.id
    WHERE i.product_id=ANY(${productIds}::uuid[]) ORDER BY i.display_order,i.id`;
  const sourcePhotoIds = scope.images.flatMap((image) =>
    image.sourceProductImageId ? [image.sourceProductImageId] : [],
  );
  const [foreignImage] = await tx<{ found: boolean }[]>`
    SELECT EXISTS (SELECT FROM public.product_images
      WHERE id=ANY(${sourcePhotoIds}::uuid[]) AND NOT(product_id=ANY(${productIds}::uuid[]))) AS found`;
  if (foreignImage?.found)
    fail("O identificador da foto pertence a outro produto.");
  const artistImages = await tx<DestinationImage[]>`
    SELECT id,artist_id AS owner,role::text,0 AS "order",false AS "primary",
      alt_text AS alt,media_asset_id AS asset FROM public.artist_images
    WHERE artist_id=ANY(${artistIds}::uuid[])`;
  const assets = await tx<Asset[]>`
    SELECT a.id,coalesce(a.product_id,a.artist_id) AS owner,btrim(a.original_sha256) AS hash,
      v.kind::text AS kind,v.object_key AS path
    FROM public.media_assets a JOIN public.media_variants v ON v.media_asset_id=a.id
    WHERE a.status='ready' AND
      (a.product_id=ANY(${productIds}::uuid[]) OR a.artist_id=ANY(${artistIds}::uuid[]))
      AND v.kind::text IN ('gallery','artist_profile','artist_logo','presentation')
    ORDER BY a.id`;
  const links = await tx<{ id: string; asset: string }[]>`
    SELECT product_image_id AS id,media_asset_id AS asset FROM public.product_media_links
    WHERE product_image_id IN (SELECT id FROM public.product_images WHERE product_id=ANY(${productIds}::uuid[]))`;
  const media: MediaPlan[] = [];
  for (const source of scope.images) {
    const artist = source.target.type === "artist";
    const role =
      source.target.type === "artist" ? source.target.role : undefined;
    const kind =
      source.target.type === "artist"
        ? ARTIST_IMAGE_VARIANT[source.target.role]
        : "gallery";
    const current = artist
      ? artistImages.find(
          (row) => row.owner === source.target.id && row.role === role,
        )
      : productImages.find((row) => row.id === source.sourceProductImageId);
    if (current && current.owner !== source.target.id)
      fail("O identificador da foto pertence a outro produto.");
    const candidates = assets.filter(
      (row) =>
        row.owner === source.target.id &&
        row.hash === source.sha256 &&
        row.kind === kind,
    );
    const asset =
      candidates.find((row) => row.id === current?.asset) ??
      candidates.find(
        (row) =>
          !links.some((link) => link.asset === row.id) &&
          !artistImages.some((link) => link.asset === row.id),
      );
    if (!asset && candidates.length)
      fail(
        "O mesmo objeto está associado a outra foto. Preserve o ID de origem.",
      );
    if (asset && !asset.path.startsWith("private/"))
      fail("A mídia de destino precisa estar no armazenamento privado.");
    const id = source.sourceProductImageId ?? `${source.target.id}/${role}`;
    const oldAsset = assets.find(
      (row) =>
        row.kind === kind &&
        (current?.asset
          ? row.id === current.asset
          : !!current?.path && row.path === current.path),
    );
    const before = current
      ? {
          alt: current.alt,
          order: current.order,
          primary: current.primary,
          linked: current.asset !== null,
          sha256: oldAsset?.hash ?? null,
        }
      : undefined;
    const after = {
      alt: source.altText,
      order: source.order,
      primary: source.primary && source.linked,
      linked: source.linked,
      sha256: source.sha256,
    };
    const change = diff("media", id, before, after);
    if (change) changes.push(change);
    media.push({ source, asset, current });
  }
  for (const image of productImages.filter(
    (image) =>
      !media.some((plan) => plan.source.sourceProductImageId === image.id),
  )) {
    if (image.asset || image.primary) {
      changes.push({
        entity: "media",
        id: image.id,
        fields: {
          linked: { before: !!image.asset, after: false },
          primary: { before: image.primary, after: false },
        },
      });
    }
  }
  // Remaining variation rows are production data and are never deleted or deactivated implicitly.
  const otherDefaults = await tx<{ id: string; product: string }[]>`
    SELECT id,product_id AS product FROM public.product_variations
    WHERE product_id=ANY(${productIds}::uuid[]) AND is_default`;
  if (
    otherDefaults.some(
      (row) =>
        !existingSimpleProducts.has(row.product) &&
        !scope.rows.product_variations.some(
          (variation) => variation.id === row.id,
        ) &&
        scope.rows.product_variations.some(
          (variation) =>
            variation.product_id === row.product && variation.is_default,
        ),
    )
  ) {
    fail(
      "O SKU padrão existente ficou fora do lote. Inclua-o antes de alterar o padrão.",
    );
  }
  return { changes, changedRows, media, productImages };
}

async function upsertRows(tx: TransactionSql, table: Table, rows: Row[]) {
  if (!rows.length) return;
  const tableName = `public.${quoteCatalogIdentifier(table)}`;
  const fields = columns(table);
  const fieldsForInsert = [...fields];
  const select = [...fields];
  if (table === "products") {
    fieldsForInsert.push('"price_in_cents"', '"published_at"');
    select.push("0");
    select.push(
      "CASE WHEN publication_status = 'published' THEN now() ELSE NULL END",
    );
  }
  const immutable = new Set([
    '"id"',
    ...(table === "product_variations"
      ? ['"product_id"', '"sku"']
      : ['"slug"']),
  ]);
  const update = fields
    .filter((field) => !immutable.has(field))
    .map((field) => `${field}=EXCLUDED.${field}`);
  if (table === "products")
    update.push(
      "published_at=CASE WHEN EXCLUDED.publication_status = 'published' THEN coalesce(stored.published_at,EXCLUDED.published_at) ELSE NULL END",
    );
  await tx.unsafe(
    `INSERT INTO ${tableName} AS stored (${fieldsForInsert.join(", ")})
    SELECT ${select.join(", ")} FROM jsonb_populate_recordset(NULL::${tableName}, $1::jsonb)
    WHERE true ON CONFLICT (id) DO UPDATE SET ${update.join(", ")}`,
    [JSON.stringify(rows)],
  );
}

async function storeImage(
  tx: TransactionSql,
  directory: string,
  image: ImageEntry,
  actor: string,
) {
  const media = await validateAndProcessMedia({
    bytes: await readVerifiedCatalogImage(directory, image),
    fileName: image.id + imageExtensions[image.contentType],
    declaredContentType: image.contentType,
    target: image.target,
  });
  // Deterministic private objects let a retry reuse the same storage keys after an interrupted transaction.
  const token = sha256(
    `promotion:${image.target.id}:${image.target.type === "artist" ? image.target.role : "product"}:${image.sha256}`,
  );
  const id = `${token.slice(0, 8)}-${token.slice(8, 12)}-4${token.slice(13, 16)}-8${token.slice(17, 20)}-${token.slice(20, 32)}`;
  const prefix = `private/${image.target.type}/${image.target.id}/${id}`;
  const originalKey = `${prefix}/original`;
  await tx`INSERT INTO public.media_assets (id,product_id,artist_id,status,original_object_key,
      original_content_type,original_size_bytes,original_width,original_height,original_sha256,
      idempotency_key,created_by_user_id)
    VALUES (${id},${image.target.type === "product" ? image.target.id : null},
      ${image.target.type === "artist" ? image.target.id : null},'pending',${originalKey},
      ${media.original.contentType},${media.original.bytes.length},${media.original.width},
      ${media.original.height},${media.original.sha256},${`promote_${token}`},${actor})`;
  await putPrivateMediaObject({
    key: originalKey,
    bytes: media.original.bytes,
    contentType: media.original.contentType,
    sha256: media.original.sha256,
  });
  for (const variant of media.variants) {
    const key = `${prefix}/${variant.kind}.webp`;
    await putPrivateMediaObject({
      key,
      bytes: variant.bytes,
      contentType: variant.contentType,
      sha256: variant.sha256,
    });
    await tx`INSERT INTO public.media_variants (media_asset_id,kind,object_key,content_type,size_bytes,width,height,sha256)
      VALUES (${id},${variant.kind},${key},${variant.contentType},${variant.bytes.length},
        ${variant.width},${variant.height},${variant.sha256})`;
  }
  await tx`UPDATE public.media_assets SET status='ready' WHERE id=${id}`;
  const kind =
    image.target.type === "product"
      ? "gallery"
      : ARTIST_IMAGE_VARIANT[image.target.role];
  return {
    id,
    owner: image.target.id,
    hash: image.sha256,
    kind,
    path: `${prefix}/${kind}.webp`,
  };
}

export async function applyCatalogPromotion(
  tx: TransactionSql,
  scope: Scope,
  prepared: Awaited<ReturnType<typeof prepareCatalogPromotion>>,
  directory: string,
  actor: string,
) {
  for (const table of tables) {
    const changed = prepared.changedRows.get(table) ?? [];
    if (table === "product_variations") {
      const ids = changed
        .filter((row) => !row.is_default)
        .map((row) => String(row.id));
      if (ids.length)
        await tx`UPDATE public.product_variations SET is_default=false WHERE id=ANY(${ids}::uuid[]) AND is_default`;
    }
    await upsertRows(tx, table, changed);
  }
  for (const entry of prepared.changes.filter(
    (row) => row.entity === "product_categories",
  )) {
    const ids = scope.categoriesByProduct[entry.id] ?? [];
    await tx`DELETE FROM public.product_categories WHERE product_id=${entry.id} AND NOT(category_id=ANY(${ids}::uuid[]))`;
    for (const category of ids)
      await tx`INSERT INTO public.product_categories (product_id,category_id) VALUES (${entry.id},${category}) ON CONFLICT DO NOTHING`;
  }
  const changedImageIds = new Set(
    prepared.changes
      .filter((change) => change.entity === "media")
      .map((change) => change.id),
  );
  const galleryChanges = new Set(
    prepared.changes
      .filter(
        (change) =>
          change.entity === "media" &&
          Object.keys(change.fields).some((field) => field !== "alt"),
      )
      .map((change) => change.id),
  );
  const productsWithMediaChanges = new Set([
    ...prepared.productImages
      .filter((image) => galleryChanges.has(image.id))
      .map((image) => image.owner),
    ...prepared.media
      .filter(
        (plan) =>
          plan.source.target.type === "product" &&
          galleryChanges.has(plan.source.sourceProductImageId ?? ""),
      )
      .map((plan) => plan.source.target.id),
  ]);
  for (const product of productsWithMediaChanges) {
    const desired = prepared.media.filter(
      (plan) =>
        plan.source.target.type === "product" &&
        plan.source.target.id === product,
    );
    const existing = prepared.productImages.filter(
      (image) => image.owner === product,
    );
    const highest = Math.max(
      -1,
      ...existing.map((image) => image.order),
      ...desired.map((plan) => plan.source.order),
    );
    if (highest + existing.length + 1 > 2_147_483_647)
      fail("A ordem da galeria excede o limite permitido.");
    for (const [index, image] of existing.entries()) {
      await tx`UPDATE public.product_images SET display_order=${highest + index + 1},is_primary=false WHERE id=${image.id}`;
      if (
        !desired.some(
          (plan) =>
            plan.source.sourceProductImageId === image.id &&
            plan.source.linked &&
            plan.asset?.id === image.asset,
        )
      )
        await tx`DELETE FROM public.product_media_links WHERE product_image_id=${image.id}`;
    }
  }
  for (const plan of prepared.media) {
    const { source, current } = plan;
    const id =
      source.sourceProductImageId ??
      `${source.target.id}/${source.target.type === "artist" ? source.target.role : ""}`;
    const rebuild =
      source.target.type === "product" &&
      productsWithMediaChanges.has(source.target.id);
    if (!rebuild && !changedImageIds.has(id)) continue;
    if (!rebuild && source.target.type === "product") {
      await tx`UPDATE public.product_images SET alt_text=${source.altText}
        WHERE id=${id} AND product_id=${source.target.id}`;
      continue;
    }
    const asset =
      plan.asset ?? (await storeImage(tx, directory, source, actor));
    if (source.target.type === "product") {
      await tx`INSERT INTO public.product_images (id,product_id,file_path,alt_text,display_order,is_primary)
        VALUES (${id},${source.target.id},${asset.path},${source.altText},${source.order},${source.primary && source.linked})
        ON CONFLICT (id) DO UPDATE SET file_path=EXCLUDED.file_path,alt_text=EXCLUDED.alt_text,
          display_order=EXCLUDED.display_order,is_primary=EXCLUDED.is_primary
        WHERE product_images.product_id=EXCLUDED.product_id`;
      if (source.linked)
        await tx`INSERT INTO public.product_media_links (product_image_id,media_asset_id)
        VALUES (${id},${asset.id}) ON CONFLICT (product_image_id) DO UPDATE
        SET media_asset_id=EXCLUDED.media_asset_id`;
    } else {
      await tx`INSERT INTO public.artist_images (id,artist_id,media_asset_id,role,alt_text)
        VALUES (${current?.id ?? randomUUID()},${source.target.id},${asset.id},${source.target.role},${source.altText})
        ON CONFLICT (artist_id,role) DO UPDATE SET media_asset_id=EXCLUDED.media_asset_id,alt_text=EXCLUDED.alt_text`;
      if (source.target.role === "profile")
        await tx`UPDATE public.artists SET photo_path=${asset.path} WHERE id=${source.target.id}`;
    }
  }
  await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
}

export async function catalogPromotion(input: {
  directory: string;
  bundle: CatalogBundle;
  approval: unknown;
  sourceDigest: string;
  expected?: string;
}) {
  const scope = selectCatalogPromotion(input.bundle, input.approval);
  const actor = process.env.COLLAB_PRODUCTION_CATALOG_ADMIN_ID ?? "";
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
    fail("Confira o operador ADMIN e o bucket privado de produção.");
  }
  const client = postgres(target.dsn, {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    await verifyProductionDatabase(drizzle({ client, schema }), target);
    const isolation = input.expected
      ? "isolation level serializable"
      : "isolation level repeatable read read only";
    return await client.begin(isolation, async (tx) => {
      const [operator] = await tx<{ valid: boolean }[]>`
        SELECT EXISTS (SELECT FROM public."user" WHERE id=${actor}::uuid AND role=${AUTH_ROLES.admin})
          AND current_user=${target.user} AND current_database()=${target.databaseName}
          AND (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid())
          AND EXISTS (SELECT FROM pg_database WHERE datname=current_database()
            AND shobj_description(oid,'pg_database')=${target.marker}) AS valid`;
      if (!operator?.valid)
        fail("A sessão privada ou o operador ADMIN divergiu.");
      if (input.expected) {
        const [lock] = await tx<{ acquired: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${CATALOG_LOCK[0]},${CATALOG_LOCK[1]}) AS acquired`;
        if (!lock?.acquired)
          fail("Outra transferência de catálogo está em execução.");
        for (const [type, rows] of [
          ["artist", scope.rows.artists],
          ["product", scope.rows.products],
        ] as const) {
          for (const id of rows.map((row) => String(row.id)).sort())
            await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`${type}:${id}`},0))`;
        }
      }
      const prepared = await prepareCatalogPromotion(tx, scope);
      const planSha256 = sha256(
        JSON.stringify(
          comparable({
            version: "promotion-v1",
            source: input.sourceDigest,
            approval: input.approval,
            changes: prepared.changes,
            assets: prepared.media.map((plan) => plan.asset?.id ?? null),
          }),
        ),
      );
      for (const plan of prepared.media) {
        if (!plan.asset)
          await readVerifiedCatalogImage(input.directory, plan.source);
      }
      if (input.expected && prepared.changes.length) {
        if (input.expected !== planSha256)
          fail("A prévia mudou. Gere uma nova prévia antes de publicar.");
        await applyCatalogPromotion(
          tx,
          scope,
          prepared,
          input.directory,
          actor,
        );
      }
      return {
        planSha256,
        changed: prepared.changes.length,
        changes: prepared.changes,
        published: !!input.expected && prepared.changes.length > 0,
      };
    });
  } finally {
    await client.end({ timeout: 5 });
  }
}
