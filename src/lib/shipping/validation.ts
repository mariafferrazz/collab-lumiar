import { MAX_CART_QUANTITY, MAX_COMMERCE_ITEMS } from "@/lib/commerce/storage";
import type { ShippingQuoteRequest } from "@/types/shipping";

const IDENTIFIER_PATTERN = /^[A-Za-z0-9-]{1,128}$/u;

export class ShippingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShippingInputError";
  }
}

export function normalizeBrazilianPostalCode(value: unknown): string {
  if (typeof value !== "string") {
    throw new ShippingInputError("Informe um CEP brasileiro válido.");
  }
  const postalCode = value.replace(/\D/gu, "");
  if (!/^\d{8}$/u.test(postalCode) || postalCode === "00000000") {
    throw new ShippingInputError("Informe um CEP brasileiro válido.");
  }
  return postalCode;
}

export function formatBrazilianPostalCode(value: string): string {
  const postalCode = value.replace(/\D/gu, "").slice(0, 8);
  return postalCode.length > 5
    ? `${postalCode.slice(0, 5)}-${postalCode.slice(5)}`
    : postalCode;
}

export function parseShippingQuoteRequest(
  value: unknown,
): ShippingQuoteRequest {
  if (!value || typeof value !== "object") {
    throw new ShippingInputError("Solicitação de frete inválida.");
  }
  const input = value as Record<string, unknown>;
  if (
    !Array.isArray(input.items) ||
    input.items.length < 1 ||
    input.items.length > MAX_COMMERCE_ITEMS
  ) {
    throw new ShippingInputError("Informe os itens que serão enviados.");
  }
  const merged = new Map<string, ShippingQuoteRequest["items"][number]>();
  for (const candidate of input.items) {
    if (!candidate || typeof candidate !== "object") {
      throw new ShippingInputError("Um item do frete é inválido.");
    }
    const item = candidate as Record<string, unknown>;
    if (
      typeof item.productId !== "string" ||
      !IDENTIFIER_PATTERN.test(item.productId) ||
      typeof item.variationId !== "string" ||
      !IDENTIFIER_PATTERN.test(item.variationId) ||
      !Number.isSafeInteger(item.quantity) ||
      (item.quantity as number) < 1 ||
      (item.quantity as number) > MAX_CART_QUANTITY
    ) {
      throw new ShippingInputError("Um item do frete é inválido.");
    }
    const key = `${item.productId}:${item.variationId}`;
    const previous = merged.get(key);
    const quantity = (previous?.quantity ?? 0) + (item.quantity as number);
    if (quantity > MAX_CART_QUANTITY) {
      throw new ShippingInputError("A quantidade solicitada é inválida.");
    }
    merged.set(key, {
      productId: item.productId,
      variationId: item.variationId,
      quantity,
    });
  }
  return {
    postalCode: normalizeBrazilianPostalCode(input.postalCode),
    items: [...merged.values()],
  };
}
