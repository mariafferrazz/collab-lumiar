import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";

import * as schema from "@/db/schema";
import type { TikTokListingSettings } from "@/db/schema/tiktok-shop-catalog";
import { createTikTokCatalogService } from "@/lib/server/tiktok-shop/catalog";
import { createTikTokCatalogStore } from "@/lib/server/tiktok-shop/catalog-store";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";

type AttachMedia = (
  sql: Sql,
  input: {
    productId: string;
    productImageId: string;
    actorUserId: string;
    largeHeight: number;
  },
) => Promise<string>;

const mockEnvironment = {
  TIKTOK_SHOP_ENABLED: "true",
  TIKTOK_SHOP_APP_KEY: "MOCK_CATALOG_KEY",
  TIKTOK_SHOP_APP_SECRET: "MOCK_CATALOG_SECRET",
};
const success = (data: unknown) => Response.json({ code: 0, data });

export async function checkTikTokShopCatalogWithMock(
  sql: Sql,
  attachMedia: AttachMedia,
) {
  const previousEnv = new Map(
    Object.keys(mockEnvironment).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, mockEnvironment);
  try {
    const actorUserId = randomUUID();
    const artist = randomUUID();
    const connection = randomUUID();
    const policy = randomUUID();
    await sql`INSERT INTO "user" (id, name, email, role)
      VALUES (${actorUserId}, 'Admin Catálogo Mock', 'tiktok-catalog@example.invalid', 'ADMIN')`;
    await sql`INSERT INTO artists (id, artistic_name, biography)
      VALUES (${artist}, '[MOCK] Artista do catálogo', 'Dados do teste isolado')`;
    await sql`INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
      VALUES (${connection}, 'tiktok_shop', 'sandbox', '94000', 'active')`;
    await sql`INSERT INTO financial_pricing_policies (id, code, version, status, effective_from, source, approved_by_user_id, approved_at)
      VALUES (${policy}, 'MOCK_TIKTOK_CATALOG', 1, 'approved', now() - interval '1 day', 'Teste', ${actorUserId}, now())`;

    async function seed(name: string) {
      const productId = randomUUID();
      const productImageId = randomUUID();
      const red = randomUUID();
      const blue = randomUUID();
      await sql`INSERT INTO products (id, artist_id, name, slug, description, price_in_cents)
        VALUES (${productId}, ${artist}, 'Peça de cerâmica', ${`mock-${name}`}, 'Cerâmica <artesanal> da COLLAB.', 15000)`;
      await sql`INSERT INTO product_variations (id, product_id, sku, color, available_quantity, is_default)
        VALUES (${red}, ${productId}, ${`MOCK-${name.toUpperCase()}-RED`}, 'Vermelho', 3, true),
               (${blue}, ${productId}, ${`MOCK-${name.toUpperCase()}-BLUE`}, 'Azul', 4, false)`;
      await sql`INSERT INTO product_financial_costs (
        product_id, policy_id, artist_cost_in_cents, commercial_addition_in_cents,
        owner_share_in_cents, organizer_share_in_cents, rounding_residual_in_cents,
        commercial_base_in_cents, calculation_version
      ) VALUES (${productId}, ${policy}, 10000, 4000, 2000, 2000, 0, 14000, 'collab-cost-v1')`;
      await sql`INSERT INTO shipping_profiles (
        product_id, item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
        package_weight_grams, package_height_cm, package_width_cm, package_length_cm
      ) VALUES (${productId}, 350, 7, 12, 12, 500, 10, 16, 16)`;
      await sql`INSERT INTO product_images (id, product_id, file_path, alt_text, is_primary)
        VALUES (${productImageId}, ${productId}, ${`/images/mock-${name}.png`}, 'Foto de cerâmica', true)`;
      await attachMedia(sql, {
        productId,
        productImageId,
        actorUserId,
        largeHeight: 320,
      });
      return { productId, variants: [red, blue] };
    }
    const existing = await seed("existing");
    const fresh = await seed("fresh");
    const uncertain = await seed("uncertain");

    type RemoteSku = {
      id: string;
      seller_sku: string;
      external_sku_id?: string;
    };
    const remote = new Map<
      string,
      {
        id: string;
        title: string;
        status: string;
        skus: RemoteSku[];
        external_product_id?: string;
      }
    >([
      [
        "94001",
        {
          id: "94001",
          title: "[MOCK] Anúncio existente",
          status: "ACTIVATE",
          skus: [
            { id: "94101", seller_sku: "MOCK-EXISTING-RED" },
            { id: "94102", seller_sku: "SKU-antigo" },
          ],
        },
      ],
    ]);
    const writes: { path: string; body: unknown }[] = [];
    let rejectValidation = false;
    let duplicateFound = false;
    let loseReceipt = false;
    const provider = createTikTokShopClient(async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://open-api.tiktokglobalshop.com");
      const path = url.pathname;
      switch (path) {
        case "/product/202309/categories":
          return success({
            categories: [
              {
                id: "101",
                local_name: "Cerâmica",
                is_leaf: true,
                permission_statuses: ["AVAILABLE"],
              },
              {
                id: "102",
                local_name: "Restrita",
                is_leaf: true,
                permission_statuses: ["INVITE_ONLY"],
              },
            ],
          });
        case "/logistics/202309/warehouses":
          return success({
            warehouses: [
              {
                id: "201",
                name: "[MOCK] Armazém BR",
                effect_status: "ENABLED",
                type: "SALES_WAREHOUSE",
                sub_type: "DOMESTIC_WAREHOUSE",
              },
            ],
          });
        case "/product/202309/categories/101/attributes":
          return success({
            attributes: [
              {
                id: "301",
                name: "Material",
                type: "PRODUCT_PROPERTY",
                is_requried: true,
                is_customizable: false,
                values: [{ id: "401", name: "Cerâmica" }],
              },
            ],
          });
        case "/product/202309/categories/101/rules":
          return success({
            product_certifications: [],
            size_chart: { is_required: false },
          });
        case "/product/202502/products/search":
          assert.ok(Array.isArray(JSON.parse(String(init?.body)).seller_skus));
          return success({ products: duplicateFound ? [{ id: "94001" }] : [] });
        case "/product/202309/images/upload":
          assert.ok(init?.body instanceof FormData);
          assert.equal(init.body.get("use_case"), "MAIN_IMAGE");
          assert.equal(url.searchParams.has("shop_cipher"), false);
          writes.push({ path, body: init.body });
          return success({ uri: "MOCK_HOSTED_IMAGE" });
        case "/product/202309/products/listing_check":
          writes.push({ path, body: JSON.parse(String(init?.body)) });
          return success(
            rejectValidation
              ? { check_result: "FAILED", fail_reasons: [{ code: 12019006 }] }
              : { check_result: "PASS" },
          );
        case "/product/202309/products": {
          const body = JSON.parse(String(init?.body));
          writes.push({ path, body });
          const id = loseReceipt ? "94003" : "94002";
          const skus = (body.skus as RemoteSku[]).map((sku, i) => ({
            id: String(Number(id) * 10 + i),
            seller_sku: sku.seller_sku,
            external_sku_id: sku.external_sku_id,
          }));
          remote.set(id, {
            id,
            skus,
            title: body.title,
            status: "ACTIVATE",
            external_product_id: body.external_product_id,
          });
          if (loseReceipt) throw new Error("MOCK_TIMEOUT_AFTER_WRITE");
          return success({ product_id: id, skus });
        }
        case "/product/202309/products/94001/prices/update":
          writes.push({ path, body: JSON.parse(String(init?.body)) });
          return success({});
        default: {
          const data = remote.get(path.split("/").at(-1) ?? "");
          return data
            ? success(data)
            : Response.json({ code: 404 }, { status: 404 });
        }
      }
    });
    const db = drizzle({ client: sql, schema });
    const store = createTikTokCatalogStore(db, connection);
    const makeService = (publishEnabled: boolean) =>
      createTikTokCatalogService({
        store,
        provider,
        accessToken: "MOCK_ACCESS_CATALOG",
        shopCipher: "MOCK_SHOP_CIPHER",
        publishEnabled,
        photoBytes: async () => new Uint8Array([1, 2, 3]),
      });
    const service = makeService(true);
    const options = (
      target: typeof fresh,
      attributeId?: string,
      priceInCents = 16000,
    ): TikTokListingSettings => ({
      warehouseId: "201",
      productAttributes: attributeId ? { "301": [`id:${attributeId}`] } : {},
      variations: target.variants.map((variationId) => ({
        variationId,
        priceInCents,
        attributes: {},
      })),
    });
    const counts = () => sql`SELECT (SELECT count(*) FROM products) AS products,
      (SELECT count(*) FROM artists) AS artists, (SELECT sum(available_quantity) FROM product_variations) AS stock`;
    const before = Array.from(await counts());

    const lookedUp = await service.lookup("94001");
    assert.equal(lookedUp.skus.length, 2);
    await assert.rejects(
      service.attach(existing.productId, "94001", {}),
      /Informe um ID/,
    );
    await service.attach(existing.productId, "94001", {
      [existing.variants[1]]: "94102",
    });
    await service.attach(existing.productId, "94001", {
      [existing.variants[1]]: "94102",
    });
    await assert.rejects(
      service.attach(fresh.productId, "94001", {
        [fresh.variants[0]]: "94101",
        [fresh.variants[1]]: "94102",
      }),
      /já está vinculado/,
    );
    assert.equal((await store.state(fresh.productId)).link, undefined);

    const pricePreview = (await service.overview(existing.productId))
      .priceReview;
    assert.deepEqual(pricePreview.errors, []);
    assert.equal(pricePreview.prices[0].variation.sitePriceInCents, 15000);
    assert.equal(pricePreview.prices[0].price, 16000);
    await service.updatePrices(existing.productId, pricePreview.fingerprint);
    assert.deepEqual(writes.pop()?.body, {
      skus: ["94101", "94102"].map((id) => ({
        id,
        price: { currency: "BRL", amount: "160.00" },
      })),
    });

    await assert.rejects(
      service.save(fresh.productId, "102", () => ({
        revision: 0,
        settings: options(fresh, "401"),
      })),
      /categoria final autorizada/,
    );
    await store.save(
      fresh.productId,
      "101",
      options(fresh, undefined, 13000),
      0,
    );
    const invalid = (await service.workspace(fresh.productId)).preview;
    assert.ok(invalid);
    assert.ok(invalid.errors.includes("Preencha Material."));
    assert.ok(invalid.errors.some((message) => message.includes("mais 60%")));
    assert.equal(writes.length, 0);
    await store.save(fresh.productId, "101", options(fresh, "401"), 1);
    const preview = (await service.workspace(fresh.productId)).preview;
    assert.ok(preview);
    assert.deepEqual(preview.errors, []);
    assert.match(preview.payload.description, /&lt;artesanal&gt;/);
    await assert.rejects(
      makeService(false).publish(fresh.productId, preview.fingerprint),
      /desativada/,
    );
    await assert.rejects(
      service.publish(fresh.productId, invalid.fingerprint),
      /Revise a prévia/,
    );
    duplicateFound = true;
    await assert.rejects(
      service.publish(fresh.productId, preview.fingerprint),
      /SKUs/,
    );
    assert.equal(writes.length, 0);
    duplicateFound = false;

    rejectValidation = true;
    await assert.rejects(
      service.publish(fresh.productId, preview.fingerprint),
      /12019006/,
    );
    assert.equal(
      (await store.state(fresh.productId)).draft?.submissionPhase,
      null,
    );
    assert.ok(!writes.some(({ path }) => path === "/product/202309/products"));
    rejectValidation = false;

    const submissions = await Promise.allSettled([
      service.publish(fresh.productId, preview.fingerprint),
      service.publish(fresh.productId, preview.fingerprint),
    ]);
    assert.equal(
      submissions.filter(
        (outcome) =>
          outcome.status === "fulfilled" && outcome.value === "submitted",
      ).length,
      1,
    );
    const creates = writes.filter(
      ({ path }) => path === "/product/202309/products",
    );
    assert.equal(creates.length, 1);
    assert.equal((await store.state(fresh.productId)).mappedSkus.length, 2);
    const payload = creates[0].body as {
      save_mode: string;
      idempotency_key: string;
      main_images: { uri: string }[];
      external_product_id: string;
      skus: { inventory: { quantity: number }[] }[];
    };
    assert.equal(payload.save_mode, "LISTING");
    assert.match(payload.idempotency_key, /^[0-9a-f-]{36}$/);
    assert.equal(payload.external_product_id, fresh.productId);
    assert.deepEqual(payload.main_images, [{ uri: "MOCK_HOSTED_IMAGE" }]);
    assert.ok(payload.skus.every((sku) => sku.inventory[0].quantity === 0));

    await store.save(uncertain.productId, "101", options(uncertain, "401"), 0);
    const pending = (await service.workspace(uncertain.productId)).preview;
    assert.ok(pending);
    loseReceipt = true;
    assert.equal(
      await service.publish(uncertain.productId, pending.fingerprint),
      "pending",
    );
    await assert.rejects(
      service.publish(uncertain.productId, pending.fingerprint),
      /está em envio/,
    );
    await service.attach(uncertain.productId, "94003", {});
    assert.equal(
      (await store.state(uncertain.productId)).draft?.submissionPhase,
      null,
    );
    assert.deepEqual(Array.from(await counts()), before);
  } finally {
    for (const [name, value] of previousEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
