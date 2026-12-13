import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import {
  applyCatalogPromotion,
  prepareCatalogPromotion,
  selectCatalogPromotion,
} from "../../scripts/lib/catalog-promotion";
import {
  CATALOG_FORMAT,
  type CatalogBundle,
  catalogTables,
  imageFile,
  parseCatalogBundle,
  readVerifiedCatalogImage,
  sha256,
} from "../../scripts/lib/catalog-transfer";
import { stageCatalogRows } from "../../scripts/lib/catalog-transfer-database";
import { executeVerifiedMigrations } from "../../scripts/lib/migration-executor";
import { loadVerifiedMigrations } from "../../scripts/lib/migration-manifest.mjs";
import {
  PRODUCTION,
  productionTarget,
} from "../../scripts/lib/production-target";
import * as schema from "../../src/db/schema";
import {
  setProductPublicationStatus,
  updateProduct,
  updateVariation,
} from "../../src/lib/admin/catalog-repository";
import { prepareMetaCatalog } from "../../src/lib/catalog/meta-catalog";
import {
  getPersistedProductListingBySlug,
  getPersistedProductPreviewById,
  listPersistedHomeProducts,
  readMetaCatalogProducts,
} from "../../src/lib/catalog/public-catalog-repository";
import { previewCatalogReview } from "../../src/lib/server/admin/catalog-review";

const keys = {
  artist: randomUUID(),
  category: randomUUID(),
  product: randomUUID(),
  draft: randomUUID(),
  sku: randomUUID(),
  policy: randomUUID(),
  cost: randomUUID(),
  scenario: randomUUID(),
  image: randomUUID(),
};

async function fixture() {
  const bytes = await sharp({
    create: { width: 80, height: 80, channels: 3, background: "#554433" },
  })
    .png()
    .toBuffer();
  const rows = Object.fromEntries(
    catalogTables.map((table) => [table, [] as Record<string, unknown>[]]),
  ) as CatalogBundle["rows"];
  rows.artists.push({
    id: keys.artist,
    artistic_name: "Artista teste",
    biography: "Fixture",
    instagram_handle: null,
    is_active: true,
  });
  rows.categories.push({
    id: keys.category,
    name: "Madeira teste",
    slug: "madeira-teste",
    description: null,
    parent_id: null,
    display_order: 0,
  });
  const product = {
    id: keys.product,
    name: "Produto sintético",
    slug: "produto-sintetico",
    description: "Fixture",
    artist_id: keys.artist,
    material: "Madeira",
    production_technique: "Escultura",
    characteristics: {},
    price_in_cents: 16000,
    publication_status: "published",
    published_at: "2026-01-01T00:00:00+00:00",
  };
  rows.products.push(product, {
    ...product,
    id: keys.draft,
    slug: "rascunho-test",
    price_in_cents: 0,
    publication_status: "draft",
    published_at: null,
  });
  rows.product_categories.push({
    product_id: keys.product,
    category_id: keys.category,
  });
  rows.product_variations.push({
    id: keys.sku,
    product_id: keys.product,
    sku: "SYNTHETIC-01",
    color: null,
    size: null,
    characteristics: {},
    available_quantity: 2,
    specific_price_in_cents: null,
    is_active: true,
    is_default: true,
  });
  rows.financial_pricing_policies.push({
    id: keys.policy,
    code: "SYNTHETIC",
    version: 1,
    commercial_markup_basis_points: 4000,
    owner_share_basis_points: 5000,
    organizer_share_basis_points: 5000,
    status: "approved",
    effective_from: "2020-01-01T00:00:00+00:00",
    effective_until: null,
    source: "Fixture",
  });
  rows.product_financial_costs.push({
    id: keys.cost,
    product_id: keys.product,
    variation_id: null,
    policy_id: keys.policy,
    artist_cost_in_cents: 10000,
    commercial_addition_in_cents: 4000,
    owner_share_in_cents: 2000,
    organizer_share_in_cents: 2000,
    rounding_residual_in_cents: 0,
    commercial_base_in_cents: 14000,
    calculation_version: "collab-pricing-v1",
  });
  rows.product_pricing_scenarios.push({
    id: keys.scenario,
    cost_id: keys.cost,
    payment_method: "pix",
    payment_fee_rule_id: null,
    tax_rule_id: null,
    expected_payment_fee_in_cents: null,
    expected_tax_in_cents: null,
    calculation_residual_in_cents: 0,
    final_merchandise_price_in_cents: 16000,
    status: "validated",
    is_default: true,
    calculation_version: "collab-pricing-v3",
  });
  const bundle = parseCatalogBundle({
    format: CATALOG_FORMAT,
    pricing: "collab-pricing-v3",
    rows,
    images: [
      {
        id: keys.image,
        target: { type: "product", id: keys.product },
        contentType: "image/png",
        sha256: sha256(bytes),
        altText: "Imagem sintética",
        order: 0,
        primary: true,
      },
    ],
  });
  return { bundle, bytes };
}

test("a guarda de produção recusa ambiente, marker, origem ou cadastro público divergentes", () => {
  const env = {
    RAILWAY_PROJECT_ID: PRODUCTION.projectId,
    RAILWAY_ENVIRONMENT_ID: PRODUCTION.environmentId,
    RAILWAY_ENVIRONMENT_NAME: "production",
    CATALOG_DATA_SOURCE: "persisted-railway",
    COLLAB_RAILWAY_DATABASE_MARKER: PRODUCTION.marker,
    AUTH_PUBLIC_SIGNUP_ENABLED: "false",
    MERCADO_PAGO_CHECKOUT_ENABLED: "false",
    BETTER_AUTH_URL: PRODUCTION.origin,
    DATABASE_URL:
      "postgresql://collab_app_production:fixture@postgres.railway.internal:5432/railway?sslmode=require",
  };
  assert.equal(productionTarget(env).marker, PRODUCTION.marker);
  assert.throws(() =>
    productionTarget({ ...env, RAILWAY_ENVIRONMENT_NAME: "homologacao" }),
  );
  assert.throws(() =>
    productionTarget({
      ...env,
      COLLAB_RAILWAY_DATABASE_MARKER: "COLLAB_LOCAL_DEVELOPMENT_DATABASE",
    }),
  );
  assert.throws(() =>
    productionTarget({ ...env, AUTH_PUBLIC_SIGNUP_ENABLED: "true" }),
  );
  assert.throws(() =>
    productionTarget({
      ...env,
      BETTER_AUTH_URL: "https://fixture.example.invalid",
    }),
  );
});

test("o lote exclui contas, mantém rascunhos e valida v3 e originais", async () => {
  const { bundle, bytes } = await fixture();
  assert.equal(bundle.rows.products[1]?.publication_status, "draft");
  assert.deepEqual(bundle.images[0]?.target, {
    type: "product",
    id: keys.product,
  });
  assert.throws(() =>
    parseCatalogBundle({ ...bundle, rows: { ...bundle.rows, user: [] } }),
  );
  const wrong = structuredClone(bundle);
  const scenario = wrong.rows.product_pricing_scenarios[0];
  assert.ok(scenario);
  scenario.final_merchandise_price_in_cents = 14000;
  assert.throws(() => parseCatalogBundle(wrong), /collab-pricing-v3/u);
  scenario.final_merchandise_price_in_cents = 16000;
  scenario.validated_by_user_id = randomUUID();
  assert.throws(() => parseCatalogBundle(wrong), /lista permitida/u);
  const root = await mkdtemp(
    path.join(os.tmpdir(), "collab-transfer-fixture-"),
  );
  try {
    await mkdir(path.join(root, "images"));
    const [image] = bundle.images;
    assert.ok(image);
    const file = imageFile(root, image);
    await writeFile(file, bytes);
    assert.deepEqual(await readVerifiedCatalogImage(root, image), bytes);
    await writeFile(file, "PNG modificado");
    await assert.rejects(
      () => readVerifiedCatalogImage(root, image),
      /Checksum/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("o lote preserva o identificador da foto e recusa vínculos entre produtos", async () => {
  const { bundle } = await fixture();
  const image = bundle.images[0];
  const variation = bundle.rows.product_variations[0];
  assert.ok(image && variation);
  const productImageId = randomUUID();
  image.sourceProductImageId = productImageId;
  variation.characteristics = { Essência: "Lavanda", productImageId };
  assert.equal(
    parseCatalogBundle(bundle).images[0]?.sourceProductImageId,
    productImageId,
  );
  image.target = { type: "product", id: keys.draft };
  assert.throws(() => parseCatalogBundle(bundle), /imagem de uma variação/u);
});

test("o PostgreSQL mantém rascunhos e só registra estoque de abertura uma vez", {
  skip: !process.env.COLLAB_TRANSFER_FIXTURE_URL,
}, async (t) => {
  const url = new URL(process.env.COLLAB_TRANSFER_FIXTURE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/collab_transfer_fixture");
  assert.equal(url.username, "collab_transfer_fixture");
  const sql = postgres(url.toString(), { onnotice() {}, prepare: false });
  t.after(() => sql.end({ timeout: 5 }));
  const [guard] =
    await sql`SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`;
  assert.equal(guard?.marker, "COLLAB_TRANSFER_DISPOSABLE_FIXTURE");
  await sql.begin(async (tx) =>
    executeVerifiedMigrations(tx, await loadVerifiedMigrations("drizzle"), {
      raise: (code) => {
        throw new Error(code);
      },
    }),
  );
  const actor = randomUUID();
  await sql`INSERT INTO "user" (id, name, email, role) VALUES (${actor}, 'Fixture', 'transfer@example.invalid', 'ADMIN')`;
  const { bundle } = await fixture();
  for (let attempt = 0; attempt < 2; attempt++) {
    await sql.begin(async (tx) => {
      await stageCatalogRows(tx, bundle, actor);
      await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
    });
  }
  const [counts] = await sql`
    SELECT (SELECT count(*)::int FROM products WHERE publication_status = 'draft') AS drafts,
      (SELECT count(*)::int FROM stock_movements WHERE variation_id = ${keys.sku}) AS openings,
      (SELECT site_available FROM stock_balances WHERE variation_id = ${keys.sku}) AS available,
      (SELECT final_merchandise_price_in_cents FROM product_pricing_scenarios WHERE id = ${keys.scenario}) AS price,
      (SELECT validated_by_user_id FROM product_pricing_scenarios WHERE id = ${keys.scenario}) AS actor
  `;
  assert.deepEqual(
    { ...counts },
    { drafts: 2, openings: 1, available: 2, price: 16000, actor },
  );
  const variation = bundle.rows.product_variations[0];
  assert.ok(variation);
  variation.available_quantity = 3;
  await assert.rejects(
    sql.begin((tx) => stageCatalogRows(tx, bundle, actor)),
    /Conflito/u,
  );
  await t.test(
    "exportação Meta lê preço, estoque multicanal e mídia do catálogo persistido",
    async () => {
      const imageId = randomUUID();
      const mediaId = randomUUID();
      const digest = "a".repeat(64);
      await sql.begin(async (tx) => {
        await tx`
        INSERT INTO shipping_profiles (
          product_id, item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
          package_weight_grams, package_height_cm, package_width_cm, package_length_cm
        ) VALUES (${keys.product}, 200, 10, 12, 14, 250, 12, 14, 16)
      `;
        await tx`
        INSERT INTO product_images (id, product_id, file_path, alt_text, is_primary)
        VALUES (${imageId}, ${keys.product}, 'synthetic', 'Imagem sintética', true)
      `;
        await tx`
        INSERT INTO media_assets (
          id, product_id, status, original_object_key, original_content_type,
          original_size_bytes, original_width, original_height, original_sha256,
          idempotency_key, created_by_user_id
        ) VALUES (
          ${mediaId}, ${keys.product}, 'ready', 'private/fixture/original.png',
          'image/png', 900, 650, 600, ${digest}, 'synthetic-meta', ${actor}
        )
      `;
        for (const kind of ["card", "gallery", "large"]) {
          await tx`
          INSERT INTO media_variants (media_asset_id, kind, object_key, content_type,
            size_bytes, width, height, sha256)
          VALUES (${mediaId}, ${kind}, ${`private/fixture/${kind}.webp`},
            'image/webp', 700, 650, 600, ${digest})
        `;
        }
        await tx`INSERT INTO product_media_links (product_image_id, media_asset_id) VALUES (${imageId}, ${mediaId})`;
        await tx`UPDATE products SET publication_status = 'published', published_at = now() WHERE id = ${keys.product}`;
        await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
      });
      const db = drizzle({ client: sql, schema });
      const catalog = prepareMetaCatalog(await readMetaCatalogProducts(db));
      assert.equal(catalog.rows.length, 1);
      assert.equal(catalog.rows[0]?.price, "160.00 BRL");
      assert.equal(catalog.rows[0]?.availability, "in stock");
      assert.equal(
        catalog.rows[0]?.image_link,
        `https://www.collablumiar.com.br/media/public/${mediaId}/catalog.jpg`,
      );
      assert.equal(catalog.rows[0]?.product_type, "Madeira teste");
      assert.ok(
        catalog.issues.some(
          ({ productId, reasons }) =>
            productId === keys.draft && reasons.includes("unpublished"),
        ),
      );

      await sql.begin(async (tx) => {
        await tx`UPDATE product_variations SET available_quantity = 0 WHERE id = ${keys.sku}`;
        await tx`INSERT INTO stock_channel_policies (variation_id, exclusive_channel) VALUES (${keys.sku}, 'tiktok_shop')`;
      });
      const exclusive = prepareMetaCatalog(await readMetaCatalogProducts(db));
      assert.equal(exclusive.rows[0]?.availability, "out of stock");
      assert.equal(exclusive.rows[0]?.id, catalog.rows[0]?.id);

      await sql`UPDATE media_variants SET width = 400 WHERE media_asset_id = ${mediaId} AND kind = 'gallery'`;
      const undersized = prepareMetaCatalog(await readMetaCatalogProducts(db));
      assert.equal(undersized.rows.length, 0);
      assert.ok(
        undersized.issues.some(
          ({ productId, reasons }) =>
            productId === keys.product && reasons.includes("image"),
        ),
      );
    },
  );
  await t.test(
    "promoção preserva estoque, reordena o catálogo e reutiliza fotos existentes",
    async () => {
      const first = randomUUID();
      const second = randomUUID();
      const product = keys.draft;
      const mainVariation = randomUUID();
      const newProduct = randomUUID();
      const primaryAsset = randomUUID();
      const secondaryAsset = randomUUID();
      await sql.begin(async (tx) => {
        await tx`INSERT INTO product_variations (id,product_id,sku,available_quantity,is_default)
        VALUES (${mainVariation},${product},'SYNTHETIC-PROMOTE',4,true)`;
        await tx`UPDATE products SET characteristics = characteristics || '{"__collabProductMode":{"kind":"simple"}}'::jsonb
          WHERE id = ${product}`;
        for (const [index, id, asset] of [
          [0, first, primaryAsset],
          [1, second, secondaryAsset],
        ] as const) {
          const checksum = (index ? "c" : "b").repeat(64);
          const objectKey = `private/fixture/${id}/gallery.webp`;
          await tx`INSERT INTO product_images (id,product_id,file_path,alt_text,display_order,is_primary)
          VALUES (${id},${product},${objectKey},'Original',${index},${index === 0})`;
          await tx`INSERT INTO media_assets (id,product_id,status,original_object_key,original_content_type,
          original_size_bytes,original_width,original_height,original_sha256,idempotency_key,created_by_user_id)
          VALUES (${asset},${product},'ready',${`private/fixture/${id}/original`},
            'image/png',700,100,100,${checksum},${`test-${id}`},${actor})`;
          for (const kind of ["card", "gallery", "large"]) {
            await tx`INSERT INTO media_variants (media_asset_id,kind,object_key,content_type,size_bytes,width,height,sha256)
            VALUES (${asset},${kind},${`private/fixture/${id}/${kind}.webp`},'image/webp',500,100,100,${checksum})`;
          }
          if (!index)
            await tx`INSERT INTO product_media_links (product_image_id,media_asset_id) VALUES (${id},${asset})`;
        }
      });
      const source = structuredClone(bundle);
      const draft = source.rows.products.find((row) => row.id === product);
      assert.ok(draft);
      draft.description = "Título literal.\n\nDescrição aprovada, com quebra.";
      source.rows.products.push({
        ...draft,
        id: newProduct,
        slug: "promocao-nova",
      });
      source.rows.product_categories.push({
        product_id: product,
        category_id: keys.category,
      });
      source.rows.product_variations.push({
        id: mainVariation,
        product_id: product,
        sku: "SYNTHETIC-PROMOTE",
        color: null,
        size: null,
        characteristics: { Tipo: "Nome oficial", productImageId: second },
        available_quantity: 0,
        specific_price_in_cents: null,
        is_active: true,
        is_default: false,
      });
      source.images.push(
        ...[second, first].map((id, index) => ({
          id,
          sourceProductImageId: id,
          target: { type: "product" as const, id: product },
          contentType: "image/png" as const,
          sha256: (index ? "b" : "c").repeat(64),
          altText: "Descrição alternativa literal.",
          order: index,
          primary: index === 0,
        })),
      );
      const approval = {
        artists: [],
        categories: [],
        products: [
          { id: product, status: "published", images: [second] },
          { id: newProduct, status: "draft", images: [] },
        ],
      };
      const scope = selectCatalogPromotion(
        parseCatalogBundle(source, true),
        approval,
      );
      const preview = await sql.begin("READ ONLY", (tx) =>
        prepareCatalogPromotion(tx, scope),
      );
      assert.ok(preview.changes.some((change) => change.fields.description));
      assert.ok(preview.media.every((plan) => plan.asset));
      await sql.begin(async (tx) => {
        await applyCatalogPromotion(tx, scope, preview, "unused", actor);
      });
      const after = await sql.begin("READ ONLY", (tx) =>
        prepareCatalogPromotion(tx, scope),
      );
      assert.deepEqual(after.changes, []);
      const [configuration] =
        await sql`SELECT p.characteristics -> '__collabProductMode' AS mode, v.is_default
        FROM products p JOIN product_variations v ON v.product_id=p.id
        WHERE p.id=${product} AND v.id=${mainVariation}`;
      assert.deepEqual(configuration, {
        mode: { kind: "simple" },
        is_default: true,
      });
      const approvedImage = scope.images.find(
        (image) => image.sourceProductImageId === second,
      );
      assert.ok(approvedImage);
      approvedImage.altText = "Somente o texto alternativo mudou.";
      const metadata = await sql.begin("READ ONLY", (tx) =>
        prepareCatalogPromotion(tx, scope),
      );
      assert.equal(metadata.changes.length, 1);
      assert.deepEqual(Object.keys(metadata.changes[0]?.fields ?? {}), ["alt"]);
      await sql.begin((tx) =>
        applyCatalogPromotion(tx, scope, metadata, "unused", actor),
      );
      assert.deepEqual(
        (
          await sql.begin("READ ONLY", (tx) =>
            prepareCatalogPromotion(tx, scope),
          )
        ).changes,
        [],
      );
      const [observed] =
        await sql`SELECT p.description,p.price_in_cents,p.publication_status,
      v.available_quantity,v.characteristics,
      (SELECT media_asset_id FROM product_media_links WHERE product_image_id=${second}) AS linked,
      (SELECT media_asset_id FROM product_media_links WHERE product_image_id=${first}) AS private,
      (SELECT publication_status FROM products WHERE id=${newProduct}) AS draft
      FROM products p JOIN product_variations v ON v.product_id=p.id WHERE p.id=${product}`;
      assert.deepEqual(
        { ...observed },
        {
          description: draft.description,
          price_in_cents: 0,
          publication_status: "published",
          available_quantity: 4,
          characteristics: { Tipo: "Nome oficial", productImageId: second },
          linked: secondaryAsset,
          private: null,
          draft: "draft",
        },
      );
      await sql`UPDATE products SET characteristics = characteristics - '__collabProductMode' WHERE id=${product}`;
    },
  );
  await t.test(
    "o ADMIN revisa e reassocia um original sem expor rascunhos",
    async () => {
      const previousDsn = process.env.DATABASE_URL;
      process.env.DATABASE_URL = url.toString();
      const {
        listAdminProductMedia,
        readMediaVariant,
        setProductMediaAssociation,
      } = await import("../../src/lib/server/media/repository");
      if (previousDsn === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDsn;
      const database = drizzle({ client: sql, schema });
      const productId = keys.draft;
      const library = await listAdminProductMedia(productId, database);
      assert.equal(library.items.length, 2);
      const privatePhoto = library.items.find((row) => !row.linked);
      assert.ok(privatePhoto?.imageId);
      assert.ok(
        await readMediaVariant(
          { assetId: privatePhoto.assetId, kind: "gallery", access: "admin" },
          database,
        ),
      );
      assert.equal(
        await readMediaVariant(
          { assetId: privatePhoto.assetId, kind: "gallery", access: "public" },
          database,
        ),
        null,
      );

      const product = await getPersistedProductPreviewById(database, productId);
      assert.ok(product);
      const reference = previewCatalogReview(
        product,
        {
          productId,
          name: "Referência local",
          description: "Linha um.\n\nLinha dois.",
          material: null,
          productionTechnique: null,
          characteristics: { Volume: "10 mL" },
          images: [
            {
              id: privatePhoto.imageId,
              order: 0,
              alt: "Foto em revisão",
              primary: true,
            },
          ],
          variations: [],
          alerts: ["Conferir o rótulo."],
        },
        library.items,
      );
      assert.deepEqual(reference.description, "Linha um.\n\nLinha dois.");
      assert.equal(
        reference.images[0]?.src,
        `/media/admin/${privatePhoto.assetId}/gallery`,
      );
      await assert.rejects(
        setProductMediaAssociation(
          { productId, assetId: privatePhoto.assetId, linked: true },
          database,
        ),
        /rascunho/u,
      );

      const persisted =
        await sql`SELECT slug,artist_id,name FROM products WHERE id=${productId}`;
      const row = persisted[0];
      assert.ok(row);
      await updateProduct(database, productId, {
        name: row.name,
        slug: row.slug,
        description: "Dois parágrafos.\n\nLiteral.",
        artistId: row.artist_id,
        categoryIds: [keys.category],
        material: null,
        productionTechnique: null,
        priceInCents: 0,
        publicationStatus: "draft",
        characteristics: { Volume: "10 mL" },
      });
      await assert.rejects(
        setProductMediaAssociation(
          {
            productId: keys.product,
            assetId: privatePhoto.assetId,
            linked: true,
          },
          database,
        ),
      );
      const alreadyLinked = library.items.find((row) => row.linked);
      assert.ok(alreadyLinked);
      await assert.rejects(
        setProductMediaAssociation(
          {
            productId,
            assetId: privatePhoto.assetId,
            linked: true,
            additionalAssetIds: [randomUUID()],
          },
          database,
        ),
        /Foto pronta deste produto/u,
      );
      assert.deepEqual(
        await listAdminProductMedia(productId, database),
        library,
      );
      const selection = {
        productId,
        assetId: privatePhoto.assetId,
        linked: true,
        additionalAssetIds: [alreadyLinked.assetId, privatePhoto.assetId],
      };
      const updated = await setProductMediaAssociation(selection, database);
      const replay = await setProductMediaAssociation(selection, database);
      assert.deepEqual(replay, updated);
      assert.equal(updated.items.filter((row) => row.linked).length, 2);
      const linked = updated.items.find(
        (row) => row.assetId === privatePhoto.assetId,
      );
      assert.equal(linked?.imageId, privatePhoto.imageId);
      assert.equal(linked?.linked, true);
      assert.equal(
        await readMediaVariant(
          { assetId: privatePhoto.assetId, kind: "gallery", access: "public" },
          database,
        ),
        null,
      );

      const [sku] =
        await sql`SELECT id,sku FROM product_variations WHERE product_id=${productId}`;
      assert.ok(sku);
      await updateVariation(database, sku.id, {
        productId,
        sku: sku.sku,
        color: null,
        size: null,
        availableQuantity: 0,
        specificPriceInCents: null,
        isActive: true,
        isDefault: true,
        editorial: {
          optionName: "Tipo",
          optionLabel: "Opção revisada",
          blendName: null,
          productImageId: privatePhoto.imageId,
        },
      });
      const [stored] =
        await sql`SELECT available_quantity,characteristics FROM product_variations WHERE id=${sku.id}`;
      assert.equal(stored?.available_quantity, 4);
      assert.deepEqual(stored?.characteristics, {
        Tipo: "Opção revisada",
        productImageId: privatePhoto.imageId,
      });

      await assert.rejects(
        setProductPublicationStatus(database, productId, "published"),
      );
      await sql`UPDATE products SET material='Madeira', production_technique='Escultura' WHERE id=${productId}`;
      await setProductPublicationStatus(database, productId, "published");
      assert.ok(
        await readMediaVariant(
          { assetId: privatePhoto.assetId, kind: "gallery", access: "public" },
          database,
        ),
      );
      const expected = [alreadyLinked.assetId, privatePhoto.assetId];
      const listing = await getPersistedProductListingBySlug(
        database,
        row.slug,
      );
      assert.deepEqual(
        listing?.images.map(({ src }) => src),
        expected.map((id) => `/media/public/${id}/gallery`),
      );
      assert.equal(
        listing?.variations[0]?.image?.src,
        `/media/public/${privatePhoto.assetId}/gallery`,
      );
      const home = (await listPersistedHomeProducts(database)).find(
        ({ id }) => id === productId,
      );
      assert.deepEqual(
        home?.images.map(({ src }) => src),
        expected.map((id) => `/media/public/${id}/card`),
      );

      await setProductPublicationStatus(database, productId, "draft");
      assert.ok(
        (await listPersistedHomeProducts(database)).every(
          ({ id }) => id !== productId,
        ),
      );
      await setProductMediaAssociation(
        { productId, assetId: privatePhoto.assetId, linked: false },
        database,
      );
      const hidden = (
        await listAdminProductMedia(productId, database)
      ).items.find((row) => row.assetId === privatePhoto.assetId);
      assert.equal(hidden?.linked, false);
      assert.equal(hidden?.status, "ready");
      assert.equal(hidden?.imageId, privatePhoto.imageId);

      await setProductPublicationStatus(database, productId, "published");
      const withoutPrivate = await getPersistedProductListingBySlug(
        database,
        row.slug,
      );
      assert.deepEqual(
        withoutPrivate?.images.map(({ src }) => src),
        [`/media/public/${alreadyLinked.assetId}/gallery`],
      );
      assert.equal(withoutPrivate?.variations[0]?.image, undefined);
      const [preserved] =
        await sql`SELECT characteristics FROM product_variations WHERE id = ${sku.id}`;
      assert.equal(
        preserved?.characteristics.productImageId,
        privatePhoto.imageId,
      );
      assert.equal(
        await readMediaVariant(
          { assetId: privatePhoto.assetId, kind: "gallery", access: "public" },
          database,
        ),
        null,
      );
    },
  );
});
