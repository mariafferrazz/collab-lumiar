import { createHash, randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type * as schema from "@/db/schema";
import { artists } from "@/db/schema/artists";
import { user } from "@/db/schema/auth";
import { products } from "@/db/schema/catalog";
import { customerAddresses } from "@/db/schema/customers";
import type { OrderStatus } from "@/db/schema/enums";
import {
  financialPricingPolicies,
  productFinancialCosts,
  productPricingScenarios,
} from "@/db/schema/financial";
import { productVariations } from "@/db/schema/inventory";
import {
  orderIdempotencyKeys,
  orderItems,
  orderStatusHistory,
  orders,
  stockReservations,
} from "@/db/schema/orders";
import { salesChannelOrders } from "@/db/schema/sales-channels";
import {
  siteProductIsCommercial,
  siteVariationIsCommercial,
} from "@/lib/catalog/site-eligibility";
import { CURRENT_PRICING_VERSION } from "@/lib/financial/calculation";
import {
  orderChannelForBuyer,
  type SalesChannel,
} from "@/lib/orders/channel-routing";
import {
  type AdminOrderSummary,
  type OrderCreationResult,
  type OrderDetail,
  OrderOperationError,
  type OrderPreparationInput,
  type OrderSummary,
  type VerifiedPaymentConfirmation,
} from "@/lib/orders/types";
import { validateOrderPreparationInput } from "@/lib/orders/validation";
import { paymentDisplaysByOrderIds } from "@/lib/payments/repository";

export type OrderDatabase = PostgresJsDatabase<typeof schema>;
export type OrderTransaction = Parameters<
  Parameters<OrderDatabase["transaction"]>[0]
>[0];

const orderSummarySelection = {
  id: orders.id,
  status: orders.status,
  merchandiseSubtotalInCents: orders.merchandiseSubtotalInCents,
  shippingAmountInCents: orders.shippingAmountInCents,
  totalAmountInCents: orders.totalAmountInCents,
  reservationExpiresAt: orders.reservationExpiresAt,
  createdAt: orders.createdAt,
};

function databaseErrorCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    error.cause !== error
  ) {
    return databaseErrorCode(error.cause);
  }
  return undefined;
}

export function toOrderOperationError(error: unknown): OrderOperationError {
  if (error instanceof OrderOperationError) return error;
  switch (databaseErrorCode(error)) {
    case "23505":
      return new OrderOperationError(
        "CONFLICT",
        "A operação já foi registrada ou entrou em conflito.",
      );
    case "23503":
    case "23514":
      return new OrderOperationError(
        "INVALID_INPUT",
        "Os dados não atendem às regras de integridade do pedido.",
      );
    case "40001":
    case "40P01":
      return new OrderOperationError(
        "CONFLICT",
        "O estoque foi alterado por outra operação. Tente novamente.",
      );
    default:
      return new OrderOperationError(
        "INVALID_INPUT",
        "Não foi possível concluir a operação com segurança.",
      );
  }
}

function hashRequest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function lockKey(
  transaction: OrderTransaction,
  scope: string,
): Promise<void> {
  await transaction.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`,
  );
}

export async function ordersSchemaAvailable(
  database: OrderDatabase,
): Promise<boolean> {
  const rows = await database.execute(
    sql<{
      orders_table: string | null;
    }>`SELECT to_regclass('public.orders')::text AS orders_table`,
  );
  return rows[0]?.orders_table === "orders";
}

async function readExistingIdempotency(
  transaction: OrderTransaction,
  input: {
    customerUserId: string;
    operation: "create_order" | "confirm_payment";
    idempotencyKey: string;
    requestSha256: string;
  },
): Promise<string | null> {
  const rows = await transaction
    .select({
      requestSha256: orderIdempotencyKeys.requestSha256,
      orderId: orderIdempotencyKeys.orderId,
    })
    .from(orderIdempotencyKeys)
    .where(
      and(
        eq(orderIdempotencyKeys.customerUserId, input.customerUserId),
        eq(orderIdempotencyKeys.operation, input.operation),
        eq(orderIdempotencyKeys.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);
  const existing = rows[0];
  if (!existing) return null;
  if (existing.requestSha256 !== input.requestSha256 || !existing.orderId) {
    throw new OrderOperationError(
      "IDEMPOTENCY_CONFLICT",
      "A chave de idempotência já foi usada com dados diferentes.",
    );
  }
  return existing.orderId;
}

async function readOrderableItem(
  transaction: OrderTransaction,
  input: { productId: string; variationId: string; quantity: number },
) {
  const candidates = await transaction
    .select({
      productId: products.id,
      productName: products.name,
      productStatus: products.publicationStatus,
      productPriceInCents: products.priceInCents,
      artistId: artists.id,
      artistName: artists.artisticName,
      artistActive: artists.isActive,
      variationId: productVariations.id,
      sku: productVariations.sku,
      color: productVariations.color,
      size: productVariations.size,
      characteristics: productVariations.characteristics,
      specificPriceInCents: productVariations.specificPriceInCents,
      variationActive: productVariations.isActive,
      productCommerciallyEligible: siteProductIsCommercial,
      variationCommerciallyEligible: siteVariationIsCommercial,
    })
    .from(productVariations)
    .innerJoin(products, eq(productVariations.productId, products.id))
    .innerJoin(artists, eq(products.artistId, artists.id))
    .where(
      and(
        eq(productVariations.id, input.variationId),
        eq(products.id, input.productId),
      ),
    )
    .limit(1);
  const candidate = candidates[0];
  if (!candidate) {
    throw new OrderOperationError(
      "INVALID_VARIATION",
      "A variação não pertence ao produto informado.",
    );
  }
  if (
    candidate.productStatus !== "published" ||
    !candidate.artistActive ||
    !candidate.variationActive
  ) {
    throw new OrderOperationError(
      "PRODUCT_UNAVAILABLE",
      "O produto ou a variação não está disponível para pedido.",
    );
  }

  const pricing = await transaction
    .select({
      scenarioId: productPricingScenarios.id,
      finalPriceInCents: productPricingScenarios.finalMerchandisePriceInCents,
      calculationVersion: productPricingScenarios.calculationVersion,
      policyCode: financialPricingPolicies.code,
      policyVersion: financialPricingPolicies.version,
    })
    .from(productFinancialCosts)
    .innerJoin(
      productPricingScenarios,
      eq(productPricingScenarios.costId, productFinancialCosts.id),
    )
    .innerJoin(
      financialPricingPolicies,
      eq(financialPricingPolicies.id, productFinancialCosts.policyId),
    )
    .where(
      and(
        candidate.specificPriceInCents === null
          ? eq(productFinancialCosts.productId, candidate.productId)
          : eq(productFinancialCosts.variationId, candidate.variationId),
        eq(productPricingScenarios.status, "validated"),
        eq(productPricingScenarios.isDefault, true),
        eq(productPricingScenarios.calculationVersion, CURRENT_PRICING_VERSION),
      ),
    )
    .limit(1);
  const price = pricing[0];
  const expectedPrice =
    candidate.specificPriceInCents ?? candidate.productPriceInCents;
  if (
    !price ||
    price.finalPriceInCents === null ||
    price.finalPriceInCents <= 0 ||
    price.finalPriceInCents !== expectedPrice
  ) {
    throw new OrderOperationError(
      "INVALID_PRICE",
      "O preço precisa ser validado na nova regra de margem antes da compra.",
    );
  }

  if (
    !candidate.productCommerciallyEligible ||
    !candidate.variationCommerciallyEligible
  ) {
    throw new OrderOperationError(
      "PRODUCT_UNAVAILABLE",
      "O produto ou a variação ainda não tem todos os dados comerciais.",
    );
  }

  const stock = await transaction
    .update(productVariations)
    .set({
      availableQuantity: sql`${productVariations.availableQuantity} - ${input.quantity}`,
    })
    .where(
      and(
        eq(productVariations.id, input.variationId),
        eq(productVariations.productId, input.productId),
        eq(productVariations.isActive, true),
        gte(productVariations.availableQuantity, input.quantity),
        siteVariationIsCommercial,
        sql`exists (
          select 1 from ${products}
          inner join ${artists} on ${artists.id} = ${products.artistId}
          where ${products.id} = ${productVariations.productId}
            and ${siteProductIsCommercial}
        )`,
      ),
    )
    .returning({ id: productVariations.id });
  if (!stock[0]) {
    throw new OrderOperationError(
      "STOCK_UNAVAILABLE",
      "O estoque disponível não atende à quantidade solicitada.",
    );
  }

  const subtotalInCents = price.finalPriceInCents * input.quantity;
  if (!Number.isSafeInteger(subtotalInCents) || subtotalInCents <= 0) {
    throw new OrderOperationError(
      "INVALID_PRICE",
      "O subtotal do item é inválido.",
    );
  }
  return {
    ...candidate,
    ...price,
    quantity: input.quantity,
    unitPriceInCents: price.finalPriceInCents,
    subtotalInCents,
    variationSnapshot: {
      color: candidate.color,
      size: candidate.size,
      characteristics: candidate.characteristics,
    },
  };
}

export async function createOrderReservation(
  database: OrderDatabase,
  customerUserId: string,
  untrustedInput: unknown,
  options: {
    now?: Date;
    reservationMinutes?: number;
    trustedShipping?: {
      amountInCents: number;
      quotedAt: Date;
      expiresAt: Date;
      serviceId: string;
    };
  } = {},
): Promise<OrderCreationResult> {
  const validation = validateOrderPreparationInput(untrustedInput);
  if (!validation.success) {
    throw new OrderOperationError("INVALID_INPUT", validation.message);
  }
  const input: OrderPreparationInput = validation.data;
  const trustedShipping = options.trustedShipping;
  if (
    trustedShipping &&
    (!Number.isSafeInteger(trustedShipping.amountInCents) ||
      trustedShipping.amountInCents < 0 ||
      !trustedShipping.serviceId.trim() ||
      trustedShipping.quotedAt.getTime() > trustedShipping.expiresAt.getTime())
  ) {
    throw new OrderOperationError(
      "INVALID_INPUT",
      "A cotação de frete validada é inválida.",
    );
  }
  const requestSha256 = hashRequest({
    input,
    shipping: trustedShipping
      ? {
          amountInCents: trustedShipping.amountInCents,
          serviceId: trustedShipping.serviceId,
        }
      : null,
  });
  const now = options.now ?? new Date();
  const reservationMinutes = options.reservationMinutes ?? 15;
  if (
    !Number.isInteger(reservationMinutes) ||
    reservationMinutes < 1 ||
    reservationMinutes > 60
  ) {
    throw new OrderOperationError(
      "INVALID_INPUT",
      "Prazo de reserva inválido.",
    );
  }

  try {
    return await database.transaction(async (transaction) => {
      await lockKey(
        transaction,
        `order:create:${customerUserId}:${input.idempotencyKey}`,
      );
      const existingOrderId = await readExistingIdempotency(transaction, {
        customerUserId,
        operation: "create_order",
        idempotencyKey: input.idempotencyKey,
        requestSha256,
      });
      if (existingOrderId) {
        return { orderId: existingOrderId, idempotent: true };
      }

      const addresses = await transaction
        .select({
          id: customerAddresses.id,
          recipientName: customerAddresses.recipientName,
          postalCode: customerAddresses.postalCode,
          street: customerAddresses.street,
          number: customerAddresses.number,
          complement: customerAddresses.complement,
          neighborhood: customerAddresses.neighborhood,
          city: customerAddresses.city,
          stateCode: customerAddresses.stateCode,
          countryCode: customerAddresses.countryCode,
        })
        .from(customerAddresses)
        .where(
          and(
            eq(customerAddresses.id, input.addressId),
            eq(customerAddresses.userId, customerUserId),
          ),
        )
        .limit(1);
      const address = addresses[0];
      if (!address) {
        throw new OrderOperationError(
          "NOT_FOUND",
          "Endereço de entrega não encontrado.",
        );
      }

      const preparedItems = [];
      let merchandiseSubtotalInCents = 0;
      for (const item of input.items) {
        const prepared = await readOrderableItem(transaction, item);
        preparedItems.push(prepared);
        merchandiseSubtotalInCents += prepared.subtotalInCents;
      }
      if (
        !Number.isSafeInteger(merchandiseSubtotalInCents) ||
        merchandiseSubtotalInCents <= 0
      ) {
        throw new OrderOperationError(
          "INVALID_PRICE",
          "O subtotal do pedido é inválido.",
        );
      }

      const orderId = randomUUID();
      const reservationExpiresAt = new Date(
        now.getTime() + reservationMinutes * 60_000,
      );
      if (
        trustedShipping &&
        (trustedShipping.expiresAt <= now ||
          trustedShipping.expiresAt < reservationExpiresAt)
      ) {
        throw new OrderOperationError(
          "INVALID_INPUT",
          "A cotação de frete vence antes da reserva do pedido.",
        );
      }
      const shippingAmountInCents = trustedShipping?.amountInCents ?? null;
      const totalAmountInCents =
        shippingAmountInCents === null
          ? null
          : merchandiseSubtotalInCents + shippingAmountInCents;
      if (
        totalAmountInCents !== null &&
        (!Number.isSafeInteger(totalAmountInCents) || totalAmountInCents <= 0)
      ) {
        throw new OrderOperationError(
          "INVALID_PRICE",
          "O total do pedido é inválido.",
        );
      }
      const { id: addressId, ...addressSnapshot } = address;
      await transaction.insert(orders).values({
        id: orderId,
        customerUserId,
        addressId,
        status: "awaiting_payment",
        ...addressSnapshot,
        merchandiseSubtotalInCents,
        shippingAmountInCents,
        totalAmountInCents,
        reservationExpiresAt,
      });

      for (const item of preparedItems) {
        const itemId = randomUUID();
        await transaction.insert(orderItems).values({
          id: itemId,
          orderId,
          productId: item.productId,
          variationId: item.variationId,
          artistId: item.artistId,
          pricingScenarioId: item.scenarioId,
          productName: item.productName,
          artistName: item.artistName,
          sku: item.sku,
          variationSnapshot: item.variationSnapshot,
          financialPolicyCode: item.policyCode,
          financialPolicyVersion: item.policyVersion,
          financialCalculationVersion: item.calculationVersion,
          quantity: item.quantity,
          unitPriceInCents: item.unitPriceInCents,
          subtotalInCents: item.subtotalInCents,
        });
        await transaction.insert(stockReservations).values({
          orderId,
          orderItemId: itemId,
          variationId: item.variationId,
          quantity: item.quantity,
          expiresAt: reservationExpiresAt,
        });
      }
      await transaction.insert(orderIdempotencyKeys).values({
        customerUserId,
        operation: "create_order",
        idempotencyKey: input.idempotencyKey,
        requestSha256,
        orderId,
      });
      return { orderId, idempotent: false };
    });
  } catch (error) {
    throw toOrderOperationError(error);
  }
}

async function releaseActiveReservations(
  transaction: OrderTransaction,
  orderId: string,
  status: "released" | "expired",
  now: Date,
): Promise<void> {
  const released = await transaction
    .update(stockReservations)
    .set({ status, resolvedAt: now })
    .where(
      and(
        eq(stockReservations.orderId, orderId),
        eq(stockReservations.status, "active"),
      ),
    )
    .returning({
      variationId: stockReservations.variationId,
      quantity: stockReservations.quantity,
    });
  for (const reservation of released) {
    await transaction
      .update(productVariations)
      .set({
        availableQuantity: sql`${productVariations.availableQuantity} + ${reservation.quantity}`,
      })
      .where(eq(productVariations.id, reservation.variationId));
  }
}

export async function cancelCustomerOrder(
  database: OrderDatabase,
  customerUserId: string,
  orderId: string,
  now = new Date(),
): Promise<void> {
  try {
    await database.transaction(async (transaction) => {
      await lockKey(transaction, `order:${orderId}`);
      const rows = await transaction
        .select({ status: orders.status })
        .from(orders)
        .where(
          and(
            eq(orders.id, orderId),
            eq(orders.customerUserId, customerUserId),
          ),
        )
        .limit(1);
      const current = rows[0];
      if (!current) {
        throw new OrderOperationError("NOT_FOUND", "Pedido não encontrado.");
      }
      if (current.status === "cancelled") return;
      if (!new Set(["initiated", "awaiting_payment"]).has(current.status)) {
        throw new OrderOperationError(
          "INVALID_STATUS",
          "Este pedido não pode mais ser cancelado.",
        );
      }
      await releaseActiveReservations(transaction, orderId, "released", now);
      await transaction
        .update(orders)
        .set({ status: "cancelled" })
        .where(eq(orders.id, orderId));
    });
  } catch (error) {
    throw toOrderOperationError(error);
  }
}

export async function expireOrderReservation(
  database: OrderDatabase,
  orderId: string,
  now = new Date(),
): Promise<void> {
  try {
    await database.transaction(async (transaction) => {
      await lockKey(transaction, `order:${orderId}`);
      const rows = await transaction
        .select({
          customerUserId: orders.customerUserId,
          status: orders.status,
          reservationExpiresAt: orders.reservationExpiresAt,
        })
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);
      const current = rows[0];
      if (!current) {
        throw new OrderOperationError("NOT_FOUND", "Pedido não encontrado.");
      }
      if (!current.customerUserId) {
        throw new OrderOperationError(
          "INVALID_STATUS",
          "A reserva é gerenciada pelo TikTok Shop.",
        );
      }
      if (current.status === "expired") return;
      if (
        current.status !== "awaiting_payment" ||
        !current.reservationExpiresAt ||
        current.reservationExpiresAt > now
      ) {
        throw new OrderOperationError(
          "INVALID_STATUS",
          "A reserva ainda não pode ser expirada.",
        );
      }
      await releaseActiveReservations(transaction, orderId, "expired", now);
      await transaction
        .update(orders)
        .set({ status: "expired" })
        .where(eq(orders.id, orderId));
    });
  } catch (error) {
    throw toOrderOperationError(error);
  }
}

export async function advanceAdminOrderStatus(
  database: OrderDatabase,
  orderId: string,
  nextStatus: Extract<
    OrderStatus,
    "preparing_shipment" | "shipped" | "delivered"
  >,
): Promise<{ changed: boolean }> {
  const expectedCurrent = {
    preparing_shipment: "paid",
    shipped: "preparing_shipment",
    delivered: "shipped",
  } as const;
  try {
    return await database.transaction(async (transaction) => {
      await lockKey(transaction, `order:${orderId}`);
      const rows = await transaction
        .select({
          status: orders.status,
          customerUserId: orders.customerUserId,
        })
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);
      const current = rows[0];
      if (!current) {
        throw new OrderOperationError("NOT_FOUND", "Pedido não encontrado.");
      }
      if (!current.customerUserId) {
        throw new OrderOperationError(
          "INVALID_STATUS",
          "O envio é gerenciado pelo TikTok Shop.",
        );
      }
      if (current.status === nextStatus) return { changed: false };
      if (current.status !== expectedCurrent[nextStatus]) {
        throw new OrderOperationError(
          "INVALID_STATUS",
          "O pedido não pode avançar para este status.",
        );
      }
      const updated = await transaction
        .update(orders)
        .set({ status: nextStatus })
        .where(
          and(
            eq(orders.id, orderId),
            eq(orders.status, expectedCurrent[nextStatus]),
          ),
        )
        .returning({ id: orders.id });
      if (!updated[0]) {
        throw new OrderOperationError(
          "CONFLICT",
          "O pedido foi alterado por outra operação.",
        );
      }
      return { changed: true };
    });
  } catch (error) {
    throw toOrderOperationError(error);
  }
}

export async function confirmOrderPayment(
  database: OrderDatabase,
  orderId: string,
  confirmation: VerifiedPaymentConfirmation,
  options: {
    afterConfirm?: (transaction: OrderTransaction) => Promise<void>;
  } = {},
): Promise<void> {
  if (
    confirmation.provider !== "mercado_pago" ||
    confirmation.providerVerified !== true ||
    !confirmation.providerPaymentId.trim() ||
    !Number.isSafeInteger(confirmation.amountInCents) ||
    confirmation.amountInCents <= 0
  ) {
    throw new OrderOperationError(
      "PAYMENT_UNVERIFIED",
      "O pagamento não possui confirmação confiável do provedor.",
    );
  }
  const requestSha256 = hashRequest({
    orderId,
    provider: confirmation.provider,
    providerPaymentId: confirmation.providerPaymentId,
    amountInCents: confirmation.amountInCents,
  });
  try {
    await database.transaction(async (transaction) => {
      await lockKey(transaction, `order:${orderId}`);
      const rows = await transaction
        .select({
          customerUserId: orders.customerUserId,
          status: orders.status,
          totalAmountInCents: orders.totalAmountInCents,
          reservationExpiresAt: orders.reservationExpiresAt,
          paymentReference: orders.paymentReference,
        })
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);
      const current = rows[0];
      if (!current?.customerUserId) {
        throw new OrderOperationError("NOT_FOUND", "Pedido não encontrado.");
      }
      const existingOrderId = await readExistingIdempotency(transaction, {
        customerUserId: current.customerUserId,
        operation: "confirm_payment",
        idempotencyKey: confirmation.idempotencyKey,
        requestSha256,
      });
      if (existingOrderId === orderId && current.status === "paid") return;
      if (
        current.status !== "awaiting_payment" ||
        current.totalAmountInCents === null ||
        current.totalAmountInCents !== confirmation.amountInCents ||
        !current.reservationExpiresAt ||
        current.reservationExpiresAt <= confirmation.verifiedAt
      ) {
        throw new OrderOperationError(
          "INVALID_STATUS",
          "O pedido não pode receber confirmação de pagamento.",
        );
      }

      await transaction.execute(
        sql`SELECT set_config('collab.payment_confirmation', 'verified', true)`,
      );
      await transaction
        .update(orders)
        .set({
          status: "paid",
          paymentProvider: confirmation.provider,
          paymentReference: confirmation.providerPaymentId,
          paidAt: confirmation.verifiedAt,
        })
        .where(eq(orders.id, orderId));
      await transaction
        .update(stockReservations)
        .set({ status: "consumed", resolvedAt: confirmation.verifiedAt })
        .where(
          and(
            eq(stockReservations.orderId, orderId),
            eq(stockReservations.status, "active"),
          ),
        );
      await transaction.insert(orderIdempotencyKeys).values({
        customerUserId: current.customerUserId,
        operation: "confirm_payment",
        idempotencyKey: confirmation.idempotencyKey,
        requestSha256,
        orderId,
      });
      await options.afterConfirm?.(transaction);
    });
  } catch (error) {
    throw toOrderOperationError(error);
  }
}

export async function listCustomerOrders(
  database: OrderDatabase,
  customerUserId: string,
): Promise<OrderSummary[]> {
  const rows = await database
    .select(orderSummarySelection)
    .from(orders)
    .where(eq(orders.customerUserId, customerUserId))
    .orderBy(desc(orders.createdAt), desc(orders.id));
  const payments = await paymentDisplaysByOrderIds(
    database,
    rows.map(({ id }) => id),
  );
  return rows.map((order) => ({
    ...order,
    payment: payments.get(order.id) ?? null,
  }));
}

async function marketplaceOrderDetails(
  database: OrderDatabase,
  orderIds: string[],
) {
  if (!orderIds.length)
    return new Map<
      string,
      { externalOrderId: string; externalStatus?: string }
    >();
  const rows = await database
    .select({
      orderId: salesChannelOrders.orderId,
      externalOrderId: salesChannelOrders.externalOrderId,
      externalStatus: sql<
        string | null
      >`${salesChannelOrders}."external_status"`,
    })
    .from(salesChannelOrders)
    .where(inArray(salesChannelOrders.orderId, orderIds));
  return new Map(
    rows.map((row) => [
      row.orderId,
      {
        externalOrderId: row.externalOrderId,
        externalStatus: row.externalStatus ?? undefined,
      },
    ]),
  );
}

export async function listAdminOrders(
  database: OrderDatabase,
  channel?: SalesChannel | null,
): Promise<AdminOrderSummary[]> {
  const rows = await database
    .select({
      ...orderSummarySelection,
      customerUserId: orders.customerUserId,
      customerName: user.name,
      customerEmail: user.email,
    })
    .from(orders)
    .leftJoin(user, eq(orders.customerUserId, user.id))
    .where(
      channel === "site"
        ? isNotNull(orders.customerUserId)
        : channel === "tiktok_shop"
          ? isNull(orders.customerUserId)
          : undefined,
    )
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(200);
  const [payments, marketplace] = await Promise.all([
    paymentDisplaysByOrderIds(
      database,
      rows.filter(({ customerUserId }) => customerUserId).map(({ id }) => id),
    ),
    marketplaceOrderDetails(
      database,
      rows.filter(({ customerUserId }) => !customerUserId).map(({ id }) => id),
    ),
  ]);
  return rows.map(({ customerUserId, ...order }) => ({
    ...order,
    ...marketplace.get(order.id),
    channel: orderChannelForBuyer(customerUserId),
    payment: payments.get(order.id) ?? null,
  }));
}

export async function listTikTokOrderImportIssues(
  database: OrderDatabase,
  shop?: { environment: string; externalShopId: string } | null,
) {
  const [schema] = await database.execute<{ ready: boolean }>(sql`
    SELECT to_regclass('public.sales_channel_orders') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'sales_channel_orders' AND column_name = 'import_error'
      ) AS ready
  `);
  if (!schema?.ready) return [];
  return database.execute<{
    connection_id: string;
    external_order_id: string;
    import_error: string;
    can_retry: boolean;
  }>(sql`
    SELECT o.connection_id, o.external_order_id, o.import_error,
      (c.status = 'active' AND o.import_claim_id IS NULL AND o.webhook_updated_at IS NOT NULL) AS can_retry
    FROM sales_channel_orders o
    JOIN sales_channel_connections c ON c.id = o.connection_id AND c.channel_code = 'tiktok_shop'
    WHERE o.import_error IS NOT NULL
      ${shop ? sql`AND c.environment = ${shop.environment} AND c.external_shop_id = ${shop.externalShopId}` : sql.empty()}
    ORDER BY o.import_requested_at DESC, o.external_order_id LIMIT 20
  `);
}

async function readOrderDetail(
  database: OrderDatabase,
  orderId: string,
  customerUserId?: string,
): Promise<OrderDetail | null> {
  const rows = await database
    .select({
      ...orderSummarySelection,
      customerUserId: orders.customerUserId,
      recipientName: orders.recipientName,
      postalCode: orders.postalCode,
      street: orders.street,
      number: orders.number,
      complement: orders.complement,
      neighborhood: orders.neighborhood,
      city: orders.city,
      stateCode: orders.stateCode,
      countryCode: orders.countryCode,
    })
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId),
        customerUserId ? eq(orders.customerUserId, customerUserId) : undefined,
      ),
    )
    .limit(1);
  if (!rows[0]) return null;
  const { customerUserId: localBuyer, ...order } = rows[0];
  const [items, history] = await Promise.all([
    database
      .select({
        id: orderItems.id,
        productId: orderItems.productId,
        variationId: orderItems.variationId,
        productName: orderItems.productName,
        artistName: orderItems.artistName,
        sku: orderItems.sku,
        variationSnapshot: orderItems.variationSnapshot,
        quantity: orderItems.quantity,
        unitPriceInCents: orderItems.unitPriceInCents,
        subtotalInCents: orderItems.subtotalInCents,
        financialPolicyCode: orderItems.financialPolicyCode,
        financialPolicyVersion: orderItems.financialPolicyVersion,
        financialCalculationVersion: orderItems.financialCalculationVersion,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.createdAt), asc(orderItems.id)),
    database
      .select({
        id: orderStatusHistory.id,
        previousStatus: orderStatusHistory.previousStatus,
        nextStatus: orderStatusHistory.nextStatus,
        source: orderStatusHistory.source,
        createdAt: orderStatusHistory.createdAt,
      })
      .from(orderStatusHistory)
      .where(eq(orderStatusHistory.orderId, orderId))
      .orderBy(asc(orderStatusHistory.createdAt), asc(orderStatusHistory.id)),
  ]);
  if (!localBuyer) {
    const marketplace = (
      await marketplaceOrderDetails(database, [orderId])
    ).get(orderId);
    return {
      ...order,
      ...marketplace,
      items,
      history,
      channel: "tiktok_shop",
      payment: null,
    };
  }
  const payment = (await paymentDisplaysByOrderIds(database, [orderId])).get(
    orderId,
  );
  return {
    ...order,
    items,
    history,
    channel: "site",
    payment: payment ?? null,
  };
}

export function getCustomerOrder(
  database: OrderDatabase,
  customerUserId: string,
  orderId: string,
): Promise<OrderDetail | null> {
  return readOrderDetail(database, orderId, customerUserId);
}

export function getAdminOrder(
  database: OrderDatabase,
  orderId: string,
): Promise<OrderDetail | null> {
  return readOrderDetail(database, orderId);
}
