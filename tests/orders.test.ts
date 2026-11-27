import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { ORDER_STATUS_LABELS } from "@/lib/orders/types";
import {
  isOrderId,
  validateOrderPreparationInput,
} from "@/lib/orders/validation";

const productId = "ae62be84-2aa1-4cc8-9f29-232462b70545";
const variationId = "cc55cf64-3782-444a-8b44-4a751f70c665";
const addressId = "316f12ad-e4d5-4576-9e2f-3ba387135dea";
const idempotencyKey = "00000000-0000-4000-8000-000000000001";

test("valida e agrega itens sem aceitar preços do navegador", () => {
  const input = {
    addressId,
    idempotencyKey,
    items: [
      { productId, variationId, quantity: 1, unitPriceInCents: 1 },
      { productId, variationId, quantity: 2, subtotalInCents: 2 },
    ],
    totalAmountInCents: 3,
  };
  const result = validateOrderPreparationInput(input);
  assert.deepEqual(result, {
    success: true,
    data: {
      addressId,
      idempotencyKey,
      items: [{ productId, variationId, quantity: 3 }],
    },
  });
  assert.equal(
    "totalAmountInCents" in (result.success ? result.data : {}),
    false,
  );
});

test("rejeita quantidade, IDs e coleções malformadas", () => {
  for (const input of [
    null,
    { addressId, idempotencyKey, items: [] },
    {
      addressId: "../terceiro",
      idempotencyKey,
      items: [{ productId, variationId, quantity: 1 }],
    },
    {
      addressId,
      idempotencyKey,
      items: [{ productId, variationId, quantity: 0 }],
    },
    {
      addressId,
      idempotencyKey,
      items: [{ productId, variationId, quantity: 100 }],
    },
  ]) {
    assert.equal(validateOrderPreparationInput(input).success, false);
  }
  assert.equal(isOrderId(productId), true);
  assert.equal(isOrderId("not-an-order"), false);
});

test("define todos os estados do ciclo de vida sem estado de pagamento visual", () => {
  assert.deepEqual(Object.keys(ORDER_STATUS_LABELS), [
    "initiated",
    "awaiting_payment",
    "paid",
    "cancelled",
    "expired",
    "preparing_shipment",
    "shipped",
    "delivered",
  ]);
});

test("mantém criação e confirmação de pedidos exclusivamente no servidor", async () => {
  const [service, repository, storefront, customerPage, adminPage] =
    await Promise.all([
      readFile("src/lib/server/orders.ts", "utf8"),
      readFile("src/lib/orders/repository.ts", "utf8"),
      readFile("src/app/api/storefront/commerce/route.ts", "utf8"),
      readFile("src/app/minha-conta/pedidos/page.tsx", "utf8"),
      readFile("src/app/admin/pedidos/page.tsx", "utf8"),
    ]);

  assert.match(service, /^import "server-only";/u);
  assert.match(repository, /providerVerified !== true/u);
  assert.match(repository, /set_config\('collab\.payment_confirmation'/u);
  assert.match(repository, /eq\(orders\.customerUserId, customerUserId\)/u);
  assert.doesNotMatch(storefront, /createOrder|confirmOrderPayment/u);
  assert.match(customerPage, /requireCustomerAccountSession/u);
  assert.match(adminPage, /requireAdminSession/u);
  assert.doesNotMatch(
    `${customerPage}\n${adminPage}`,
    /ACCESS_TOKEN|WEBHOOK_SECRET|artistCostInCents/u,
  );
});
