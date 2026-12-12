import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { executeVerifiedMigrations } from "../../scripts/lib/migration-executor";
import { loadVerifiedMigrations } from "../../scripts/lib/migration-manifest.mjs";
import * as schema from "../../src/db/schema";
import {
  createProduct,
  setProductPublicationStatus,
  updateProduct,
} from "../../src/lib/admin/catalog-repository";
import { validateProductAdminInput } from "../../src/lib/admin/validation";
import { prepareMetaCatalog } from "../../src/lib/catalog/meta-catalog";
import {
  getPersistedProductListingBySlug,
  getPersistedPublicCommerceProductsByIds,
  listPersistedProductListings,
  listPersistedSitemapPaths,
  listPersistedVisibleCategories,
  readMetaCatalogProducts,
  searchPersistedActiveArtists,
  searchPersistedProductListings,
} from "../../src/lib/catalog/public-catalog-repository";
import { validateCommerceState } from "../../src/lib/commerce/validation";
import { createOrderReservation } from "../../src/lib/orders/repository";
import {
  railwayCatalogTarget,
  verifyRailwayCatalogDatabase,
} from "../../src/lib/server/railway-catalog-database";

test("migração 0023 preserva catálogo e mídia, inclui vitrine no sitemap e bloqueia a comercialização incompleta", {
  skip: !process.env.COLLAB_TRANSFER_FIXTURE_URL,
}, async (t) => {
  const url = new URL(process.env.COLLAB_TRANSFER_FIXTURE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/collab_transfer_fixture");
  assert.equal(url.username, "collab_transfer_fixture");
  const sql = postgres(url.href, { onnotice() {}, prepare: false });
  t.after(() => sql.end({ timeout: 5 }));
  const [target] =
    await sql`SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`;
  assert.equal(target?.marker, "COLLAB_TRANSFER_DISPOSABLE_FIXTURE");
  const migrations = await loadVerifiedMigrations("drizzle");
  const apply = (entries: typeof migrations) =>
    sql.begin((tx) =>
      executeVerifiedMigrations(tx, entries, {
        raise(code, message) {
          throw new Error(`${code}: ${message}`);
        },
      }),
    );
  const storefrontIndex = migrations.findIndex(
    ({ id }) => id === "0023_collab_storefront_publication",
  );
  assert.equal(storefrontIndex, 23);
  const previousManifest = migrations.slice(0, storefrontIndex);
  assert.equal(previousManifest.length, 23);
  assert.equal((await apply(previousManifest)).applied.length, 23);
  const database = drizzle({ client: sql, schema });
  const [actor, buyer, artist, category, address, sku, policy, cost] =
    Array.from({ length: 8 }, () => randomUUID());
  await sql`INSERT INTO "user" (id, name, email, role) VALUES
    (${actor}, 'Admin', 'vitrine-admin@example.invalid', 'ADMIN'),
    (${buyer}, 'Cliente', 'vitrine-buyer@example.invalid', 'CUSTOMER')`;
  await sql`INSERT INTO artists (id, artistic_name, biography) VALUES (${artist}, 'Ateliê Teste', 'Artista sintética')`;
  await sql`INSERT INTO categories (id, name, slug) VALUES (${category}, 'Escultura', 'escultura-teste')`;
  const input = validateProductAdminInput({
    name: "Peça de vitrine",
    artistId: artist,
    categoryIds: [category],
    description: "Peça sintética para validar o catálogo persistido.",
    material: "Madeira",
    productionTechnique: "Escultura",
    price: "",
  });
  if (!input.success)
    throw new Error("Formulário sem preço deveria ser válido.");
  const product = await createProduct(database, input.data);
  const asset = await attachMedia(product.id);
  async function attachMedia(productId: string) {
    const image = randomUUID();
    const asset = randomUUID();
    await sql.begin(async (tx) => {
      await tx`INSERT INTO product_images (id, product_id, file_path, alt_text, is_primary)
      VALUES (${image}, ${productId}, 'synthetic', 'Imagem sintética', true)`;
      const checksum = "a".repeat(64);
      await tx`
      INSERT INTO media_assets (
        id, product_id, status, original_object_key, original_content_type,
        original_size_bytes, original_width, original_height, original_sha256,
        idempotency_key, created_by_user_id
      ) VALUES (
        ${asset}, ${productId}, 'ready', ${`private/showcase/${asset}/original.png`},
        'image/png', 900, 650, 600, ${checksum}, ${asset}, ${actor}
      )
    `;
      for (const kind of ["card", "gallery", "large"]) {
        await tx`
        INSERT INTO media_variants (media_asset_id, kind, object_key, content_type, size_bytes, width, height, sha256)
        VALUES (${asset}, ${kind}, ${`private/showcase/${asset}/${kind}.webp`}, 'image/webp', 700, 650, 600, ${checksum})
      `;
      }
      await tx`INSERT INTO product_media_links (product_image_id, media_asset_id) VALUES (${image}, ${asset})`;
    });
    return asset;
  }

  const oldUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.href;
  t.after(() => {
    if (oldUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldUrl;
  });
  const { readMediaVariant } = await import(
    "../../src/lib/server/media/repository"
  );
  const media = () =>
    readMediaVariant(
      { assetId: asset, kind: "gallery", access: "public" },
      database,
    );
  assert.equal(await media(), null);
  assert.equal(
    await getPersistedProductListingBySlug(database, product.slug),
    null,
  );
  const legacy = await createProduct(database, {
    ...input.data,
    slug: "publicado-antes-da-0023",
    name: "Peça publicada no release anterior",
    priceInCents: 16000,
  });
  const legacyMedia = await attachMedia(legacy.id);
  await sql`INSERT INTO product_variations (product_id, sku, available_quantity, is_active, is_default)
    VALUES (${legacy.id}, 'TESTE-LEGADO-01', 1, true, true)`;
  await sql`INSERT INTO financial_pricing_policies
    (id, code, version, commercial_markup_basis_points, owner_share_basis_points,
     organizer_share_basis_points, status, effective_from, source, approved_by_user_id, approved_at)
    VALUES (${policy}, 'VITRINE_TESTE', 1, 4000, 5000, 5000, 'approved',
      '2020-01-01T00:00:00Z', 'Fixture', ${actor}, now())`;
  await attachValidatedPrice(legacy.id, randomUUID());
  await setProductPublicationStatus(database, legacy.id, "published");

  const catalogSnapshot = () => sql`
    SELECT jsonb_build_object(
      'products', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM products p),
      'categories', (SELECT jsonb_agg(to_jsonb(pc) ORDER BY pc.product_id, pc.category_id) FROM product_categories pc),
      'images', (SELECT jsonb_agg(to_jsonb(pi) ORDER BY pi.id) FROM product_images pi),
      'assets', (SELECT jsonb_agg(to_jsonb(ma) ORDER BY ma.id) FROM media_assets ma),
      'variants', (SELECT jsonb_agg(to_jsonb(mv) ORDER BY mv.media_asset_id, mv.kind) FROM media_variants mv),
      'links', (SELECT jsonb_agg(to_jsonb(ml) ORDER BY ml.product_image_id) FROM product_media_links ml),
      'skus', (SELECT jsonb_agg(to_jsonb(pv) ORDER BY pv.id) FROM product_variations pv)
    ) AS snapshot
  `;
  const preservedRows = await catalogSnapshot();
  const ledger = () =>
    sql`SELECT * FROM collab_schema_migrations ORDER BY migration_id`;
  const oldLedger = await ledger();
  assert.equal(oldLedger.length, 23);
  await sql`COMMENT ON DATABASE collab_transfer_fixture IS 'COLLAB_RAILWAY_SEO_FIXTURE'`;
  const internalUrl = new URL(url);
  internalUrl.hostname = "fixture.railway.internal";
  const targetDatabase = railwayCatalogTarget(
    internalUrl.href,
    "COLLAB_RAILWAY_SEO_FIXTURE",
  );

  await assert.rejects(
    verifyRailwayCatalogDatabase(database, targetDatabase),
    /identidade ou o schema/u,
  );
  const expectedMigration = "0023_collab_storefront_publication";
  const storefrontManifest = migrations.slice(0, storefrontIndex + 1);
  const migration = await apply(storefrontManifest);
  assert.deepEqual(migration.applied, [expectedMigration]);
  assert.equal(migration.skipped.length, 23);
  await assert.rejects(
    verifyRailwayCatalogDatabase(database, targetDatabase),
    /identidade ou o schema/u,
  );
  assert.deepEqual(await catalogSnapshot(), preservedRows);
  const migratedLedger = await ledger();
  assert.equal(migratedLedger.length, 24);
  assert.deepEqual(migratedLedger.slice(0, 23), [...oldLedger]);
  const replay = await apply(storefrontManifest);
  assert.equal(replay.applied.length, 0);
  assert.deepEqual(await ledger(), migratedLedger);
  await apply(migrations);
  await verifyRailwayCatalogDatabase(database, targetDatabase);
  assert.deepEqual(await catalogSnapshot(), preservedRows);
  assert.equal(await media(), null);
  assert.equal(
    (
      await readMediaVariant(
        { assetId: legacyMedia, kind: "gallery", access: "public" },
        database,
      )
    )?.contentType,
    "image/webp",
  );
  assert.deepEqual(await listPersistedSitemapPaths(database), [
    `/artistas/${artist}`,
    "/categorias/escultura-teste",
    `/produtos/${legacy.slug}`,
  ]);

  await setProductPublicationStatus(database, legacy.id, "archived");
  await setProductPublicationStatus(database, product.id, "published");
  assert.deepEqual(await listPersistedSitemapPaths(database), [
    `/artistas/${artist}`,
    "/categorias/escultura-teste",
    `/produtos/${product.slug}`,
  ]);

  const [listed] = await listPersistedProductListings(database, artist);
  assert.equal(listed?.id, product.id);
  assert.equal(listed.priceInCents, null);
  assert.equal(listed.defaultVariation, null);
  assert.equal(listed.image.src, `/media/public/${asset}/card`);
  assert.equal((await media())?.contentType, "image/webp");
  assert.equal(
    (await listPersistedVisibleCategories(database))[0]?.productCount,
    1,
  );
  assert.equal(
    (
      await searchPersistedActiveArtists(database, {
        query: "",
        page: 1,
        pageSize: 10,
      })
    ).rows[0]?.productCount,
    1,
  );
  const filtered = await searchPersistedProductListings(database, {
    query: "",
    category: "escultura-teste",
    artist: null,
    availability: "all",
    sort: "newest",
    page: 1,
    pageSize: 10,
  });
  assert.equal(filtered.rows[0]?.id, product.id);
  const detail = await getPersistedProductListingBySlug(database, product.slug);
  assert.equal(detail?.priceInCents, null);
  assert.deepEqual(detail.variations, []);
  assert.equal(detail.images[0]?.src, `/media/public/${asset}/gallery`);
  const before = prepareMetaCatalog(await readMetaCatalogProducts(database));
  assert.equal(before.rows.length, 0);
  assert.ok(before.issues[0]?.reasons.includes("price"));
  assert.ok(before.issues[0]?.reasons.includes("noSkus"));

  const [published] =
    await sql`SELECT (extract(epoch from published_at) * 1000)::double precision AS published_ms FROM products WHERE id = ${product.id}`;
  const updated = await updateProduct(database, product.id, {
    ...input.data,
    priceInCents: 16000,
  });
  assert.equal(updated?.publicationStatus, "published");
  assert.equal(updated?.publishedAt?.getTime(), published?.published_ms);
  await sql`INSERT INTO product_variations (id, product_id, sku, available_quantity, is_active, is_default)
    VALUES (${sku}, ${product.id}, 'TESTE-VITRINE-01', 2, true, true)`;
  await sql`INSERT INTO customer_addresses
    (id, user_id, label, recipient_name, postal_code, street, number, neighborhood, city, state_code)
    VALUES (${address}, ${buyer}, 'Casa', 'Cliente', '28616095', 'Rua Teste', '1', 'Centro', 'Nova Friburgo', 'RJ')`;
  await attachValidatedPrice(product.id, cost);

  async function attachValidatedPrice(productId: string, cost: string) {
    await sql.begin(async (tx) => {
      await tx`INSERT INTO product_financial_costs
      (id, product_id, policy_id, artist_cost_in_cents, commercial_addition_in_cents,
       owner_share_in_cents, organizer_share_in_cents, rounding_residual_in_cents,
       commercial_base_in_cents, calculation_version)
      VALUES (${cost}, ${productId}, ${policy}, 10000, 4000, 2000, 2000, 0, 14000, 'collab-pricing-v1')`;
      await tx`INSERT INTO product_pricing_scenarios
      (cost_id, payment_method, calculation_residual_in_cents, final_merchandise_price_in_cents, status,
       is_default, calculation_version, validated_by_user_id, validated_at)
      VALUES (${cost}, 'pix', 0, 16000, 'validated', true, 'collab-pricing-v3', ${actor}, now())`;
    });
  }

  const item = { productId: product.id, variationId: sku, quantity: 1 };
  const order = {
    addressId: address,
    idempotencyKey: randomUUID(),
    items: [item],
  };
  const commerce = await getPersistedPublicCommerceProductsByIds(database, [
    product.id,
  ]);
  assert.equal(
    validateCommerceState({ cart: [item], favoriteProductIds: [] }, commerce)
      .cart[0]?.status,
    "unavailable",
  );
  await assert.rejects(() => createOrderReservation(database, buyer, order), {
    code: "PRODUCT_UNAVAILABLE",
  });
  const [stockBefore] =
    await sql`SELECT available_quantity FROM product_variations WHERE id = ${sku}`;
  assert.equal(stockBefore?.available_quantity, 2);
  const withoutProfile = prepareMetaCatalog(
    await readMetaCatalogProducts(database),
  );
  assert.equal(withoutProfile.rows.length, 0);
  assert.ok(withoutProfile.issues[0]?.reasons.includes("shipping"));

  await sql`INSERT INTO shipping_profiles (
    product_id, item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
    package_weight_grams, package_height_cm, package_width_cm, package_length_cm
  ) VALUES (${product.id}, 200, 10, 12, 14, 250, 12, 14, 16)`;
  const pendingCost = randomUUID();
  await sql`INSERT INTO product_financial_costs
    (id, variation_id, policy_id, artist_cost_in_cents, commercial_addition_in_cents,
     owner_share_in_cents, organizer_share_in_cents, rounding_residual_in_cents,
     commercial_base_in_cents, calculation_version)
    VALUES (${pendingCost}, ${sku}, ${policy}, 10000, 4000, 2000, 2000, 0, 14000, 'collab-pricing-v1')`;
  const pendingSku = prepareMetaCatalog(
    await readMetaCatalogProducts(database),
  );
  assert.equal(pendingSku.rows.length, 0);
  assert.ok(
    pendingSku.issues.some(
      ({ sku, reasons }) =>
        sku === "TESTE-VITRINE-01" && reasons.includes("price"),
    ),
  );
  await assert.rejects(() => createOrderReservation(database, buyer, order), {
    code: "PRODUCT_UNAVAILABLE",
  });
  await sql`DELETE FROM product_financial_costs WHERE id = ${pendingCost}`;

  const eligible = prepareMetaCatalog(await readMetaCatalogProducts(database));
  assert.equal(eligible.rows[0]?.price, "160.00 BRL");
  assert.equal(eligible.rows[0]?.availability, "in stock");
  assert.ok((await createOrderReservation(database, buyer, order)).orderId);
  const [stockAfter] =
    await sql`SELECT available_quantity FROM product_variations WHERE id = ${sku}`;
  assert.equal(stockAfter?.available_quantity, 1);
});
