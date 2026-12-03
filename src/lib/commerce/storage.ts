import { isDemoShowcase } from "@/lib/demo-showcase";
import type { StoredCartItem, StoredCommerceState } from "@/types/commerce";

const storagePrefix = isDemoShowcase ? "collab:demo" : "collab";
export const CART_STORAGE_KEY = `${storagePrefix}:cart:v1`;
export const FAVORITES_STORAGE_KEY = `${storagePrefix}:favorites:v1`;
export const MAX_COMMERCE_ITEMS = 50;
export const MAX_CART_QUANTITY = 99;

export type CommerceStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

function safeIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function safeQuantity(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= MAX_CART_QUANTITY
  );
}

export function sanitizeCartItems(value: unknown): StoredCartItem[] {
  if (!Array.isArray(value)) return [];
  const items = new Map<string, StoredCartItem>();
  for (const candidate of value.slice(0, MAX_COMMERCE_ITEMS)) {
    if (!candidate || typeof candidate !== "object") continue;
    const { productId, variationId, quantity } = candidate as Record<
      string,
      unknown
    >;
    if (
      !safeIdentifier(productId) ||
      !safeIdentifier(variationId) ||
      !safeQuantity(quantity)
    ) {
      continue;
    }
    const key = `${productId}:${variationId}`;
    const previous = items.get(key);
    items.set(key, {
      productId,
      variationId,
      quantity: Math.min(
        (previous?.quantity ?? 0) + quantity,
        MAX_CART_QUANTITY,
      ),
    });
  }
  return [...items.values()];
}

export function sanitizeFavoriteIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .slice(0, MAX_COMMERCE_ITEMS)
        .filter((candidate): candidate is string => safeIdentifier(candidate)),
    ),
  ];
}

function parseStoredValue(value: string | null): unknown {
  if (!value) return [];
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

export function readStoredCommerceState(
  storage: CommerceStorage,
): StoredCommerceState {
  return {
    cart: sanitizeCartItems(
      parseStoredValue(storage.getItem(CART_STORAGE_KEY)),
    ),
    favoriteProductIds: sanitizeFavoriteIds(
      parseStoredValue(storage.getItem(FAVORITES_STORAGE_KEY)),
    ),
  };
}

export function writeStoredCart(
  storage: CommerceStorage,
  cart: StoredCartItem[],
): StoredCartItem[] {
  const sanitized = sanitizeCartItems(cart);
  storage.setItem(CART_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

export function writeStoredFavorites(
  storage: CommerceStorage,
  favoriteProductIds: string[],
): string[] {
  const sanitized = sanitizeFavoriteIds(favoriteProductIds);
  storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

export function addCartItem(
  cart: StoredCartItem[],
  item: StoredCartItem,
): StoredCartItem[] {
  const sanitized = sanitizeCartItems([item]);
  if (!sanitized[0]) return cart;
  const existing = cart.find(
    (candidate) =>
      candidate.productId === item.productId &&
      candidate.variationId === item.variationId,
  );
  return sanitizeCartItems([
    ...cart.filter(
      (candidate) =>
        candidate.productId !== item.productId ||
        candidate.variationId !== item.variationId,
    ),
    {
      ...sanitized[0],
      quantity: Math.min(
        sanitized[0].quantity + (existing?.quantity ?? 0),
        MAX_CART_QUANTITY,
      ),
    },
  ]);
}

export function updateCartItemQuantity(
  cart: StoredCartItem[],
  productId: string,
  variationId: string,
  quantity: number,
): StoredCartItem[] {
  if (quantity <= 0) {
    return removeCartItem(cart, productId, variationId);
  }
  if (!Number.isFinite(quantity)) return cart;
  const safeNextQuantity = Math.min(
    Math.max(Math.trunc(quantity), 1),
    MAX_CART_QUANTITY,
  );
  return sanitizeCartItems(
    cart.map((item) =>
      item.productId === productId && item.variationId === variationId
        ? { ...item, quantity: safeNextQuantity }
        : item,
    ),
  );
}

export function removeCartItem(
  cart: StoredCartItem[],
  productId: string,
  variationId: string,
): StoredCartItem[] {
  return cart.filter(
    (item) => item.productId !== productId || item.variationId !== variationId,
  );
}

export function toggleFavoriteId(
  favoriteProductIds: string[],
  productId: string,
): string[] {
  if (!safeIdentifier(productId)) return favoriteProductIds;
  return favoriteProductIds.includes(productId)
    ? favoriteProductIds.filter((id) => id !== productId)
    : sanitizeFavoriteIds([...favoriteProductIds, productId]);
}
