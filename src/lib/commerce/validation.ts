import {
  MAX_CART_QUANTITY,
  sanitizeCartItems,
  sanitizeFavoriteIds,
} from "@/lib/commerce/storage";
import type {
  CommerceValidationResponse,
  PublicCommerceProduct,
  StoredCommerceState,
  ValidatedCartLine,
} from "@/types/commerce";

function safeMoney(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function parseCommerceValidationRequest(
  value: unknown,
): StoredCommerceState {
  if (!value || typeof value !== "object") {
    return { cart: [], favoriteProductIds: [] };
  }
  const input = value as Record<string, unknown>;
  return {
    cart: sanitizeCartItems(input.cart),
    favoriteProductIds: sanitizeFavoriteIds(input.favoriteProductIds),
  };
}

function unavailableLine(
  productId: string,
  variationId: string,
  requestedQuantity: number,
  message: string,
  product: PublicCommerceProduct | undefined,
): ValidatedCartLine {
  return {
    productId,
    variationId,
    requestedQuantity,
    quantity: 0,
    status: "unavailable",
    message,
    product: product?.product ?? null,
    variation: null,
    unitPriceInCents: null,
    subtotalInCents: 0,
  };
}

export function validateCommerceState(
  state: StoredCommerceState,
  catalogProducts: PublicCommerceProduct[],
): CommerceValidationResponse {
  const productsById = new Map(
    catalogProducts.map((candidate) => [candidate.product.id, candidate]),
  );
  const cart = state.cart.map((item): ValidatedCartLine => {
    const candidate = productsById.get(item.productId);
    if (!candidate) {
      return unavailableLine(
        item.productId,
        item.variationId,
        item.quantity,
        "Este produto não está mais publicado ou disponível.",
        undefined,
      );
    }
    const variation = candidate.variations.find(
      ({ id }) => id === item.variationId,
    );
    if (!variation) {
      return unavailableLine(
        item.productId,
        item.variationId,
        item.quantity,
        "A variação selecionada não está mais disponível.",
        candidate,
      );
    }
    if (!safeMoney(variation.priceInCents ?? -1)) {
      return unavailableLine(
        item.productId,
        item.variationId,
        item.quantity,
        "O preço público desta variação precisa ser revalidado.",
        candidate,
      );
    }
    if (variation.availableQuantity <= 0) {
      return unavailableLine(
        item.productId,
        item.variationId,
        item.quantity,
        "Esta variação está sem estoque.",
        candidate,
      );
    }
    const quantity = Math.min(
      item.quantity,
      variation.availableQuantity,
      MAX_CART_QUANTITY,
    );
    const unitPriceInCents = variation.priceInCents ?? 0;
    const subtotalInCents = unitPriceInCents * quantity;
    if (!safeMoney(subtotalInCents)) {
      return unavailableLine(
        item.productId,
        item.variationId,
        item.quantity,
        "Não foi possível calcular este item com segurança.",
        candidate,
      );
    }
    const adjusted = quantity !== item.quantity;
    return {
      productId: item.productId,
      variationId: item.variationId,
      requestedQuantity: item.quantity,
      quantity,
      status: adjusted ? "adjusted" : "available",
      message: adjusted
        ? `Quantidade ajustada ao estoque disponível (${quantity}).`
        : null,
      product: candidate.product,
      variation,
      unitPriceInCents,
      subtotalInCents,
    };
  });
  const favorites = state.favoriteProductIds
    .map((id) => productsById.get(id)?.product)
    .filter((product): product is NonNullable<typeof product> =>
      Boolean(product),
    );
  const availableFavoriteIds = new Set(favorites.map(({ id }) => id));
  const subtotalInCents = cart.reduce(
    (total, item) => total + item.subtotalInCents,
    0,
  );
  if (!safeMoney(subtotalInCents)) {
    throw new Error("Subtotal público fora do intervalo seguro.");
  }
  return {
    cart,
    favorites,
    unavailableFavoriteProductIds: state.favoriteProductIds.filter(
      (id) => !availableFavoriteIds.has(id),
    ),
    itemCount: cart.reduce((total, item) => total + item.quantity, 0),
    subtotalInCents,
  };
}
