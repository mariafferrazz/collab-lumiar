import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  addCartItem,
  CART_STORAGE_KEY,
  type CommerceStorage,
  FAVORITES_STORAGE_KEY,
  readStoredCommerceState,
  removeCartItem,
  toggleFavoriteId,
  updateCartItemQuantity,
  writeStoredCart,
  writeStoredFavorites,
} from "@/lib/commerce/storage";
import {
  parseCommerceValidationRequest,
  validateCommerceState,
} from "@/lib/commerce/validation";
import type { PublicCommerceProduct } from "@/types/commerce";

class MemoryStorage implements CommerceStorage {
  readonly values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }

  removeItem(key: string) {
    this.values.delete(key);
  }
}

const productId = "11111111-1111-4111-8111-111111111111";
const variationId = "22222222-2222-4222-8222-222222222222";

function commerceProduct(
  overrides: Partial<PublicCommerceProduct["variations"][number]> = {},
): PublicCommerceProduct {
  return {
    product: {
      id: productId,
      slug: "produto-sintetico",
      name: "Produto sintético",
      shortDescription: "Fixture isolada de teste.",
      priceInCents: 14_000,
      artist: { id: "artist", pathSegment: "artist", name: "Artista teste" },
      categories: [{ id: "category", slug: "teste", name: "Teste" }],
      image: { src: null, alt: "Imagem sintética" },
      availableQuantity: 3,
      defaultVariation: { id: variationId, availableQuantity: 3 },
      source: "persisted-local",
    },
    variations: [
      {
        id: variationId,
        label: "Única",
        color: null,
        size: null,
        availableQuantity: 3,
        priceInCents: 14_500,
        isDefault: true,
        ...overrides,
      },
    ],
  };
}

test("adiciona, atualiza e remove item sem persistir preço ou descrição", () => {
  let cart = addCartItem([], { productId, variationId, quantity: 1 });
  cart = addCartItem(cart, { productId, variationId, quantity: 2 });
  assert.equal(cart[0]?.quantity, 3);
  cart = updateCartItemQuantity(cart, productId, variationId, 2);
  assert.equal(cart[0]?.quantity, 2);
  const storage = new MemoryStorage();
  writeStoredCart(storage, cart);
  const serialized = storage.getItem(CART_STORAGE_KEY) ?? "";
  assert.doesNotMatch(serialized, /preço|price|produto sintético/iu);
  assert.deepEqual(readStoredCommerceState(storage).cart, cart);
  assert.deepEqual(removeCartItem(cart, productId, variationId), []);
});

test("mantém carrinho vazio e descarta armazenamento malformado", () => {
  const storage = new MemoryStorage();
  storage.setItem(CART_STORAGE_KEY, "não é json");
  storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(["", null, 42]));
  assert.deepEqual(readStoredCommerceState(storage), {
    cart: [],
    favoriteProductIds: [],
  });
});

test("calcula subtotal exclusivamente em centavos revalidados", () => {
  const result = validateCommerceState(
    { cart: [{ productId, variationId, quantity: 2 }], favoriteProductIds: [] },
    [commerceProduct()],
  );
  assert.equal(result.cart[0]?.unitPriceInCents, 14_500);
  assert.equal(result.cart[0]?.subtotalInCents, 29_000);
  assert.equal(result.subtotalInCents, 29_000);
  assert.equal(result.itemCount, 2);
});

test("ajusta quantidade ao estoque confirmado", () => {
  const result = validateCommerceState(
    { cart: [{ productId, variationId, quantity: 5 }], favoriteProductIds: [] },
    [commerceProduct()],
  );
  assert.equal(result.cart[0]?.status, "adjusted");
  assert.equal(result.cart[0]?.quantity, 3);
  assert.equal(result.subtotalInCents, 43_500);
});

test("bloqueia produto, variação, estoque e preço público inválidos", () => {
  const stored = {
    cart: [{ productId, variationId, quantity: 1 }],
    favoriteProductIds: [],
  };
  assert.equal(
    validateCommerceState(stored, []).cart[0]?.status,
    "unavailable",
  );
  assert.equal(
    validateCommerceState(stored, [{ ...commerceProduct(), variations: [] }])
      .cart[0]?.status,
    "unavailable",
  );
  assert.match(
    validateCommerceState(stored, [commerceProduct({ availableQuantity: 0 })])
      .cart[0]?.message ?? "",
    /sem estoque/iu,
  );
  assert.match(
    validateCommerceState(stored, [commerceProduct({ priceInCents: null })])
      .cart[0]?.message ?? "",
    /preço público/iu,
  );
});

test("favorita, desfavorita e oculta produto não publicado", () => {
  let favorites = toggleFavoriteId([], productId);
  assert.deepEqual(favorites, [productId]);
  const storage = new MemoryStorage();
  writeStoredFavorites(storage, favorites);
  assert.deepEqual(
    readStoredCommerceState(storage).favoriteProductIds,
    favorites,
  );
  const unavailable = validateCommerceState(
    { cart: [], favoriteProductIds: favorites },
    [],
  );
  assert.deepEqual(unavailable.favorites, []);
  assert.deepEqual(unavailable.unavailableFavoriteProductIds, [productId]);
  favorites = toggleFavoriteId(favorites, productId);
  assert.deepEqual(favorites, []);
});

test("limita entrada pública e preserva navegação interna", async () => {
  const parsed = parseCommerceValidationRequest({
    cart: [{ productId, variationId, quantity: 1 }, { price: 1_000_000 }],
    favoriteProductIds: [productId, ""],
    privateCostInCents: 1,
  });
  assert.deepEqual(parsed.cart, [{ productId, variationId, quantity: 1 }]);
  assert.deepEqual(parsed.favoriteProductIds, [productId]);
  const [route, header, card] = await Promise.all([
    readFile("src/app/api/storefront/commerce/route.ts", "utf8"),
    readFile("src/components/layout/site-header.tsx", "utf8"),
    readFile("src/components/product/product-card.tsx", "utf8"),
  ]);
  assert.match(route, /import "server-only"/u);
  assert.doesNotMatch(
    route,
    /artistCost|ownerShare|organizerShare|financialAudit/iu,
  );
  assert.match(header, /kind="cart"/u);
  assert.match(header, /kind="favorites"/u);
  assert.match(card, /ProductCardCartButton/u);
  assert.match(card, /FavoriteButton/u);
});
