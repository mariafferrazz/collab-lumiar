import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";

import * as schema from "@/db/schema";
import {
  addProductImageMetadata,
  createArtist,
  createCategory,
  createProduct,
  createVariation,
  getProductDetail,
  setProductPublicationStatus,
} from "@/lib/admin/catalog-repository";
import {
  createFinancialChargeRule,
  createFinancialPolicy,
  saveProductFinancialPricing,
  validateProductPricingScenario,
} from "@/lib/financial/repository";
import {
  cancelCustomerOrder,
  confirmOrderPayment,
  createOrderReservation,
  expireOrderReservation,
  getCustomerOrder,
} from "@/lib/orders/repository";
import { OrderOperationError } from "@/lib/orders/types";
import { LOCAL_ORDERS_REHEARSAL_MARKER } from "./lib/local-orders-migration-guard";

let validationStep = "startup";

function errorCode(error: unknown): string {
  let current = error;
  for (let depth = 0; depth < 5; depth += 1) {
    if (!current || typeof current !== "object") return "UNKNOWN";
    if ("code" in current && typeof current.code === "string") {
      return current.code;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return "UNKNOWN";
}

function rehearsalUrl(): string {
  const value = process.env.COLLAB_ORDERS_REHEARSAL_DATABASE_URL;
  if (
    process.env.DATABASE_ENVIRONMENT !== "test" ||
    process.env.MIGRATION_TARGET !== "local-orders-rehearsal" ||
    !value
  ) {
    throw new Error("O validador aceita somente o clone local de pedidos.");
  }
  const url = new URL(value);
  if (
    !new Set(["postgres:", "postgresql:"]).has(url.protocol) ||
    !new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname) ||
    !url.port ||
    decodeURIComponent(url.username) !== "collab_restore_runner" ||
    decodeURIComponent(url.pathname.replace(/^\/+/, "")) !==
      "collab_restore_validation"
  ) {
    throw new Error("O destino do validador foi recusado.");
  }
  return value;
}

async function attachReadyProductMedia(
  sql: Sql,
  input: { productId: string; productImageId: string; actorUserId: string },
) {
  const assetId = randomUUID();
  const checksum = createHash("sha256").update(assetId).digest("hex");
  await sql`
    INSERT INTO media_assets (
      id, product_id, status, original_object_key, original_content_type,
      original_size_bytes, original_width, original_height, original_sha256,
      idempotency_key, created_by_user_id
    ) VALUES (
      ${assetId}, ${input.productId}, 'ready',
      ${`private/product/${input.productId}/${assetId}/original`},
      'image/png', 128, 640, 480, ${checksum}, ${randomUUID()},
      ${input.actorUserId}
    )
  `;
  for (const kind of ["admin_thumbnail", "card", "gallery", "large"]) {
    await sql`
      INSERT INTO media_variants (
        media_asset_id, kind, object_key, content_type,
        size_bytes, width, height, sha256
      ) VALUES (
        ${assetId}, ${kind},
        ${`private/product/${input.productId}/${assetId}/${kind}.webp`},
        'image/webp', 96, 320, 240, ${checksum}
      )
    `;
  }
  await sql`
    INSERT INTO product_media_links (product_image_id, media_asset_id)
    VALUES (${input.productImageId}, ${assetId})
  `;
}

async function main() {
  const client = postgres(rehearsalUrl(), {
    max: 8,
    prepare: false,
    onnotice: () => undefined,
  });
  const database = drizzle({ client, schema });
  try {
    validationStep = "identity";
    const identity = await client<
      { marker: string | null; orders: string | null }[]
    >`
      SELECT
        shobj_description(oid, 'pg_database') AS marker,
        to_regclass('public.orders')::text AS orders
      FROM pg_database
      WHERE datname = current_database()
    `;
    assert.equal(identity[0]?.marker, LOCAL_ORDERS_REHEARSAL_MARKER);
    assert.equal(identity[0]?.orders, "orders");

    const customerId = randomUUID();
    const otherCustomerId = randomUUID();
    const adminId = randomUUID();
    const addressId = randomUUID();
    validationStep = "users-and-address";
    await client`
      INSERT INTO "user" (id, name, email, email_verified, role)
      VALUES
        (${customerId}, 'Cliente Ensaio', ${`orders-${customerId}@example.invalid`}, true, 'CUSTOMER'),
        (${otherCustomerId}, 'Outro Ensaio', ${`orders-${otherCustomerId}@example.invalid`}, true, 'CUSTOMER'),
        (${adminId}, 'Admin Ensaio', ${`orders-${adminId}@example.invalid`}, true, 'ADMIN')
    `;
    await client`
      INSERT INTO customer_addresses (
        id, user_id, label, recipient_name, postal_code, street,
        number, neighborhood, city, state_code, is_default
      ) VALUES (
        ${addressId}, ${customerId}, 'Ensaio', 'Cliente Ensaio', '28616000',
        'Rua Sintética', '10', 'Centro', 'Lumiar', 'RJ', true
      )
    `;

    validationStep = "catalog";
    const artist = await createArtist(database, {
      artisticName: "Artista Ensaio 0004",
      biography: "Registro sintético exclusivo do clone descartável.",
      photoPath: null,
      instagramHandle: null,
      isActive: true,
    });
    const category = await createCategory(database, {
      name: "Categoria Ensaio 0004",
      slug: `categoria-ensaio-${randomUUID()}`,
      description: null,
      parentId: null,
      displayOrder: 0,
    });
    const product = await createProduct(database, {
      name: "Produto Ensaio 0004",
      slug: `produto-ensaio-${randomUUID()}`,
      description: "Registro sintético exclusivo do clone descartável.",
      artistId: artist.id,
      categoryIds: [category.id],
      material: "Cerâmica",
      productionTechnique: "Modelagem manual",
      priceInCents: 0,
      publicationStatus: "draft",
    });
    const variation = await createVariation(database, {
      productId: product.id,
      sku: `ORDER-${randomUUID().slice(0, 8).toUpperCase()}`,
      color: "Vinho",
      size: "Único",
      availableQuantity: 2,
      specificPriceInCents: null,
      isActive: true,
      isDefault: true,
    });
    const image = await addProductImageMetadata(database, {
      productId: product.id,
      filePath: `catalog/${product.id}/orders.webp`,
      altText: "Imagem sintética do ensaio de pedidos",
      displayOrder: 0,
      isPrimary: true,
    });
    await attachReadyProductMedia(client, {
      productId: product.id,
      productImageId: image.id,
      actorUserId: adminId,
    });
    validationStep = "financial";
    const policy = await createFinancialPolicy(
      database,
      {
        code: `ORDER_REHEARSAL_${randomUUID().slice(0, 8)}`,
        version: 1,
        effectiveFrom: new Date(Date.now() - 86_400_000),
        effectiveUntil: null,
        source: "Política sintética do clone descartável",
        approve: true,
      },
      adminId,
    );
    const paymentRule = await createFinancialChargeRule(
      database,
      {
        kind: "payment_fee",
        name: "Taxa sintética do clone",
        paymentMethod: "pix",
        percentageBasisPoints: 500,
        fixedAmountInCents: 0,
        incidenceBase: "final_merchandise",
        applicationScope: "per_item",
        effectiveFrom: new Date(Date.now() - 86_400_000),
        effectiveUntil: null,
        source: "Regra sintética do clone descartável",
        approve: true,
      },
      adminId,
    );
    const taxRule = await createFinancialChargeRule(
      database,
      {
        kind: "tax",
        name: "Tributo sintético zero do clone",
        paymentMethod: null,
        percentageBasisPoints: 0,
        fixedAmountInCents: 0,
        incidenceBase: "commercial_base",
        applicationScope: "per_item",
        effectiveFrom: new Date(Date.now() - 86_400_000),
        effectiveUntil: null,
        source: "Regra sintética do clone descartável",
        approve: true,
      },
      adminId,
    );
    const financial = await saveProductFinancialPricing(
      database,
      {
        productId: product.id,
        variationId: null,
        artistCostInCents: 10_000,
        policyId: policy.id,
        paymentMethod: "pix",
        paymentFeeRuleId: paymentRule.id,
        taxRuleId: taxRule.id,
        isDefault: true,
      },
      adminId,
    );
    assert.ok(financial.scenario);
    await validateProductPricingScenario(
      database,
      financial.scenario.id,
      adminId,
    );
    await setProductPublicationStatus(database, product.id, "published");
    const published = await getProductDetail(database, product.id);
    const unitPrice = published?.product.priceInCents ?? 0;
    assert.ok(unitPrice > 0);

    validationStep = "order-create-and-idempotency";
    const request = {
      addressId,
      idempotencyKey: randomUUID(),
      items: [
        { productId: product.id, variationId: variation.id, quantity: 1 },
      ],
    };
    const created = await createOrderReservation(database, customerId, request);
    const replay = await createOrderReservation(database, customerId, request);
    assert.equal(replay.orderId, created.orderId);
    assert.equal(replay.idempotent, true);
    const detail = await getCustomerOrder(
      database,
      customerId,
      created.orderId,
    );
    assert.equal(detail?.items[0]?.unitPriceInCents, unitPrice);
    assert.equal(detail?.items[0]?.financialPolicyCode, policy.code);
    assert.equal(
      await getCustomerOrder(database, otherCustomerId, created.orderId),
      null,
    );
    await assert.rejects(
      confirmOrderPayment(database, created.orderId, {
        provider: "mercado_pago",
        providerPaymentId: `unverified-${randomUUID()}`,
        providerVerified: false,
        amountInCents: unitPrice,
        idempotencyKey: randomUUID(),
        verifiedAt: new Date(),
      }),
      (error) =>
        error instanceof OrderOperationError &&
        error.code === "PAYMENT_UNVERIFIED",
    );
    validationStep = "cancel";
    await cancelCustomerOrder(database, customerId, created.orderId);
    await cancelCustomerOrder(database, customerId, created.orderId);
    assert.equal(
      (await getCustomerOrder(database, customerId, created.orderId))?.status,
      "cancelled",
    );

    validationStep = "expiration";
    const expiring = await createOrderReservation(database, customerId, {
      ...request,
      idempotencyKey: randomUUID(),
    });
    await expireOrderReservation(
      database,
      expiring.orderId,
      new Date(Date.now() + 61 * 60_000),
    );
    await expireOrderReservation(
      database,
      expiring.orderId,
      new Date(Date.now() + 62 * 60_000),
    );
    assert.equal(
      (await getCustomerOrder(database, customerId, expiring.orderId))?.status,
      "expired",
    );

    validationStep = "concurrency";
    await client`
      UPDATE product_variations SET available_quantity = 1
      WHERE id = ${variation.id}
    `;
    const attempts = await Promise.allSettled([
      createOrderReservation(database, customerId, {
        ...request,
        idempotencyKey: randomUUID(),
      }),
      createOrderReservation(database, customerId, {
        ...request,
        idempotencyKey: randomUUID(),
      }),
    ]);
    assert.equal(
      attempts.filter((item) => item.status === "fulfilled").length,
      1,
    );
    assert.equal(
      attempts.filter((item) => item.status === "rejected").length,
      1,
    );
    const stock = await client<{ available_quantity: number }[]>`
      SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
    `;
    assert.equal(stock[0]?.available_quantity, 0);

    console.log(
      "[db:local-orders:validate] Criação, snapshots financeiros, reserva, idempotência, cancelamento, expiração e concorrência aprovados no clone.",
    );
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    `[db:local-orders:validate] Falha segura na etapa ${validationStep}; código ${errorCode(error)}.`,
  );
  process.exitCode = 1;
});
