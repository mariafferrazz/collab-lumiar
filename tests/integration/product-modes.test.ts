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
  createVariation,
  getProductDetail,
  saveSimpleProductSku,
  setProductPublicationStatus,
  updateProduct,
  updateVariation,
  updateVariationStock,
  upsertShippingProfile,
} from "../../src/lib/admin/catalog-repository";
import { validateProductAdminInput } from "../../src/lib/admin/validation";
import { productOptionsSnapshot } from "../../src/lib/catalog/product-mode";
import {
  getPersistedProductListingBySlug,
  getPersistedPublicCommerceProductsByIds,
} from "../../src/lib/catalog/public-catalog-repository";
import { validateCommerceState } from "../../src/lib/commerce/validation";
import { createOrderReservation } from "../../src/lib/orders/repository";

test("produto simples e opções preservam a venda e o histórico ao alternar o cadastro", {
  skip: !process.env.COLLAB_PRODUCT_MODES_TEST_URL,
}, async (t) => {
  const url = new URL(process.env.COLLAB_PRODUCT_MODES_TEST_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/collab_admin_ux_fixture");
  const sql = postgres(url.href, { onnotice() {} });
  t.after(() => sql.end({ timeout: 5 }));
  const [target] =
    await sql`SELECT shobj_description(oid, 'pg_database') AS marker
    FROM pg_database WHERE datname = current_database()`;
  assert.equal(target?.marker, "COLLAB_RAILWAY_HOMOLOGACAO_VISUAL_FIXTURE");
  const migrations = await loadVerifiedMigrations("drizzle");
  await sql.begin((tx) =>
    executeVerifiedMigrations(tx, migrations, {
      raise(code, message) {
        throw new Error(`${code} ${message}`);
      },
    }),
  );
  const db = drizzle({ client: sql, schema });
  const actor = randomUUID();
  const buyer = randomUUID();
  const artistId = randomUUID();
  const categoryId = randomUUID();
  const address = randomUUID();
  const policy = randomUUID();

  await sql`INSERT INTO "user" (id,name,email,role) VALUES
    (${actor},'Operador',${`${actor}@example.invalid`},'ADMIN'),
    (${buyer},'Cliente',${`${buyer}@example.invalid`},'CUSTOMER')`;
  await sql`INSERT INTO artists (id,artistic_name,biography) VALUES (${artistId},'Ateliê Teste','Artista de teste.')`;
  await sql`INSERT INTO categories (id,name,slug) VALUES (${categoryId},'Madeira',${categoryId})`;
  await sql`INSERT INTO customer_addresses
    (id,user_id,label,recipient_name,postal_code,street,number,neighborhood,city,state_code)
    VALUES (${address},${buyer},'Casa','Cliente','28616095','Rua Teste','1','Centro','Nova Friburgo','RJ')`;
  await sql`INSERT INTO financial_pricing_policies
    (id,code,version,commercial_markup_basis_points,owner_share_basis_points,organizer_share_basis_points,status,effective_from,source,approved_by_user_id,approved_at)
    VALUES (${policy},${policy},1,4000,5000,5000,'approved','2020-01-01T00:00:00Z','Fixture',${actor},now())`;

  const result = validateProductAdminInput({
    name: "Peça simples",
    artistId,
    categoryIds: [categoryId],
    price: "160,00",
    description: "Peça de teste da vitrine.",
    material: "Madeira",
    productionTechnique: "Escultura",
    characteristics: JSON.stringify({ Acabamento: "Óleo natural" }),
  });
  assert.ok(result.success);
  const input = result.data;
  const reuse = randomUUID().slice(0, 8).toUpperCase();

  async function preparePublication(productId: string) {
    const imageId = randomUUID();
    const asset = randomUUID();
    const cost = randomUUID();
    await sql.begin(async (tx) => {
      await tx`INSERT INTO product_images (id,product_id,file_path,alt_text,is_primary)
        VALUES (${imageId},${productId},'fixture','Capa da peça',true)`;
      await tx`INSERT INTO media_assets
        (id,product_id,status,original_object_key,original_content_type,
         original_size_bytes,original_width,original_height,original_sha256,idempotency_key,created_by_user_id)
        VALUES (${asset},${productId},'ready',${asset},'image/png',1024,1000,1000,repeat('a',64),${asset},${actor})`;
      for (const kind of ["card", "gallery", "large"]) {
        await tx`INSERT INTO media_variants (media_asset_id,kind,object_key,content_type,size_bytes,width,height,sha256)
          VALUES (${asset},${kind},${`${asset}/${kind}`},'image/webp',1024,1000,1000,repeat('b',64))`;
      }
      await tx`INSERT INTO product_media_links (product_image_id,media_asset_id) VALUES (${imageId},${asset})`;
      await tx`INSERT INTO product_financial_costs
        (id,product_id,policy_id,artist_cost_in_cents,commercial_addition_in_cents,owner_share_in_cents,organizer_share_in_cents,rounding_residual_in_cents,commercial_base_in_cents,calculation_version)
        VALUES (${cost},${productId},${policy},10000,4000,2000,2000,0,14000,'collab-pricing-v1')`;
      await tx`INSERT INTO product_pricing_scenarios
        (cost_id,payment_method,calculation_residual_in_cents,final_merchandise_price_in_cents,status,is_default,calculation_version,validated_by_user_id,validated_at)
        VALUES (${cost},'pix',0,16000,'validated',true,'collab-pricing-v3',${actor},now())`;
    });
    await upsertShippingProfile(db, {
      productId,
      variationId: null,
      itemWeightGrams: 200,
      itemHeightCm: 10,
      itemWidthCm: 12,
      itemLengthCm: 14,
      packageWeightGrams: 250,
      packageHeightCm: 12,
      packageWidthCm: 14,
      packageLengthCm: 16,
      isFragile: false,
      shipsSeparately: false,
      unitsPerPackage: 1,
    });
    return imageId;
  }

  const simple = await createProduct(db, {
    ...input,
    slug: `peca-simples-${reuse.toLowerCase()}`,
    mode: { simple: true, confirmed: false, optionsSnapshot: "[]" },
  });
  await preparePublication(simple.id);
  await setProductPublicationStatus(db, simple.id, "published");
  const unsold = await getPersistedProductListingBySlug(db, simple.slug);
  assert.equal(unsold?.simpleProduct, true);
  assert.deepEqual(unsold.variations, []);
  assert.equal(unsold.images.length, 1);
  assert.deepEqual(unsold.characteristics, { Acabamento: "Óleo natural" });

  const [firstCreation, retry] = await Promise.allSettled([
    saveSimpleProductSku(
      db,
      { productId: simple.id, sku: `SIMPLES-${reuse}`, availableQuantity: 2 },
      null,
    ),
    saveSimpleProductSku(
      db,
      { productId: simple.id, sku: `REPETIDO-${reuse}`, availableQuantity: 7 },
      null,
    ),
  ]);
  const created = [firstCreation, retry].find(
    (entry) => entry.status === "fulfilled",
  );
  assert.ok(created && created.status === "fulfilled");
  assert.equal(
    [firstCreation, retry].filter((result) => result.status === "rejected")
      .length,
    1,
  );
  const unit = await saveSimpleProductSku(
    db,
    { productId: simple.id, sku: `SIMPLES-${reuse}`, availableQuantity: 3 },
    created.value.id,
  );
  await updateVariationStock(db, {
    variationId: unit.id,
    availableQuantity: 3,
    expectedAvailableQuantity: unit.availableQuantity,
    expectedUpdatedAt: unit.updatedAt,
  });
  const actual = await getPersistedProductListingBySlug(db, simple.slug);
  assert.equal(actual?.variations[0]?.priceInCents, 16000);
  assert.equal(actual.variations[0]?.availableQuantity, 3);
  assert.equal(actual.variations[0]?.label, "Unidade");
  assert.equal(actual.logistics?.packageWeightGrams, 250);
  const item = { productId: simple.id, variationId: unit.id, quantity: 1 };
  async function cart(row: typeof item) {
    const products = await getPersistedPublicCommerceProductsByIds(db, [
      row.productId,
    ]);
    return validateCommerceState(
      { cart: [row], favoriteProductIds: [] },
      products,
    ).cart[0];
  }
  assert.equal((await cart(item))?.status, "available");
  assert.equal((await cart(item))?.variation?.label, "Unidade");
  const order = await createOrderReservation(db, buyer, {
    addressId: address,
    idempotencyKey: randomUUID(),
    items: [item],
  });
  assert.ok(order.orderId);
  assert.equal(
    (await getProductDetail(db, simple.id))?.variations[0]?.availableQuantity,
    2,
  );

  const varied = await createProduct(db, {
    ...input,
    slug: `peca-opcoes-${reuse.toLowerCase()}`,
  });
  const cover = await preparePublication(varied.id);
  const variation = {
    productId: varied.id,
    size: null,
    specificPriceInCents: null,
    isActive: true,
    isDefault: false,
  };
  const first = await createVariation(db, {
    ...variation,
    sku: `AZUL-${reuse}`,
    color: "Azul",
    availableQuantity: 4,
  });
  assert.equal(first.isDefault, true);
  const second = await createVariation(db, {
    ...variation,
    sku: `VERDE-${reuse}`,
    color: "Verde",
    availableQuantity: 6,
    isDefault: true,
  });
  assert.equal(second.isDefault, true);
  await updateVariation(db, second.id, {
    ...variation,
    sku: second.sku,
    color: second.color,
    availableQuantity: 6,
    isActive: false,
    isDefault: true,
  });
  assert.equal(
    (await getProductDetail(db, varied.id))?.variations.find((v) => v.isDefault)
      ?.id,
    first.id,
  );
  await updateVariation(db, second.id, {
    ...variation,
    sku: second.sku,
    color: second.color,
    availableQuantity: 6,
    isDefault: true,
    editorial: {
      optionName: "Tipo",
      optionLabel: "Verde",
      blendName: null,
      productImageId: cover,
    },
  });
  const detail = await getProductDetail(db, varied.id);
  assert.ok(detail);
  assert.equal(
    detail.variations.filter(({ isDefault }) => isDefault).length,
    1,
  );

  const switching = {
    ...input,
    slug: varied.slug,
    mode: {
      simple: true,
      confirmed: false,
      optionsSnapshot: productOptionsSnapshot(detail.variations),
    },
  };
  await assert.rejects(
    updateProduct(db, varied.id, switching),
    /Confirme a mudança/u,
  );
  await assert.rejects(
    updateProduct(db, varied.id, {
      ...switching,
      mode: { ...switching.mode, confirmed: true, optionsSnapshot: "[]" },
    }),
    /Confirme a mudança/u,
  );
  await updateProduct(db, varied.id, {
    ...switching,
    mode: { ...switching.mode, confirmed: true },
  });
  await assert.rejects(
    createVariation(db, {
      ...variation,
      sku: `TERCEIRA-${reuse}`,
      color: null,
      availableQuantity: 0,
    }),
    /produto simples/u,
  );
  await setProductPublicationStatus(db, varied.id, "published");
  const switched = await getPersistedProductListingBySlug(db, varied.slug);
  assert.equal(switched?.simpleProduct, true);
  assert.equal(switched.images.length, 1);
  assert.deepEqual(
    switched.variations.map(({ id, image }) => [id, image]),
    [[second.id, undefined]],
  );
  const secondItem = {
    productId: varied.id,
    variationId: second.id,
    quantity: 1,
  };
  assert.equal((await cart(secondItem))?.status, "available");
  assert.equal(
    (await cart({ ...secondItem, variationId: first.id }))?.status,
    "unavailable",
  );
  const beforeRestore = await getProductDetail(db, varied.id);
  assert.ok(beforeRestore);
  await updateProduct(db, varied.id, {
    ...switching,
    mode: {
      simple: false,
      confirmed: true,
      optionsSnapshot: productOptionsSnapshot(beforeRestore.variations),
    },
  });
  await setProductPublicationStatus(db, varied.id, "published");
  const restored = await getPersistedProductListingBySlug(db, varied.slug);
  assert.equal(restored?.simpleProduct, false);
  assert.deepEqual(
    restored.variations.map(({ id }) => id),
    [second.id, first.id],
  );
  assert.ok(restored.variations[0]?.image?.src);
  assert.equal(
    (await cart({ ...secondItem, variationId: first.id }))?.status,
    "available",
  );
  const afterRestore = await getProductDetail(db, varied.id);
  assert.deepEqual(
    afterRestore?.variations.map(
      ({ id, availableQuantity, characteristics }) => ({
        id,
        availableQuantity,
        characteristics,
      }),
    ),
    detail.variations.map(({ id, availableQuantity, characteristics }) => ({
      id,
      availableQuantity,
      characteristics,
    })),
  );
});
