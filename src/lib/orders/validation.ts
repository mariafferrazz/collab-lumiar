import { MAX_CART_QUANTITY } from "@/lib/commerce/storage";
import type { OrderPreparationInput } from "@/lib/orders/types";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type OrderPreparationValidation =
  | { success: true; data: OrderPreparationInput }
  | { success: false; message: string };

export function isOrderId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function validateOrderPreparationInput(
  value: unknown,
): OrderPreparationValidation {
  if (!value || typeof value !== "object") {
    return { success: false, message: "Dados do pedido inválidos." };
  }
  const input = value as Record<string, unknown>;
  if (
    typeof input.addressId !== "string" ||
    !UUID_PATTERN.test(input.addressId) ||
    typeof input.idempotencyKey !== "string" ||
    !UUID_PATTERN.test(input.idempotencyKey) ||
    !Array.isArray(input.items) ||
    input.items.length === 0 ||
    input.items.length > 50
  ) {
    return { success: false, message: "Dados do pedido inválidos." };
  }

  const byVariation = new Map<
    string,
    { productId: string; variationId: string; quantity: number }
  >();
  for (const candidate of input.items) {
    if (!candidate || typeof candidate !== "object") {
      return { success: false, message: "Item do pedido inválido." };
    }
    const item = candidate as Record<string, unknown>;
    if (
      typeof item.productId !== "string" ||
      !UUID_PATTERN.test(item.productId) ||
      typeof item.variationId !== "string" ||
      !UUID_PATTERN.test(item.variationId) ||
      !Number.isInteger(item.quantity) ||
      Number(item.quantity) < 1 ||
      Number(item.quantity) > MAX_CART_QUANTITY
    ) {
      return { success: false, message: "Item do pedido inválido." };
    }
    const existing = byVariation.get(item.variationId);
    if (existing && existing.productId !== item.productId) {
      return { success: false, message: "Item do pedido inválido." };
    }
    const quantity = (existing?.quantity ?? 0) + Number(item.quantity);
    if (quantity > MAX_CART_QUANTITY) {
      return { success: false, message: "Quantidade do item inválida." };
    }
    byVariation.set(item.variationId, {
      productId: item.productId,
      variationId: item.variationId,
      quantity,
    });
  }

  return {
    success: true,
    data: {
      addressId: input.addressId,
      idempotencyKey: input.idempotencyKey,
      items: [...byVariation.values()].sort((left, right) =>
        left.variationId.localeCompare(right.variationId),
      ),
    },
  };
}
