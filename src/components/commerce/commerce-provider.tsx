"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  addCartItem,
  CART_STORAGE_KEY,
  FAVORITES_STORAGE_KEY,
  readStoredCommerceState,
  removeCartItem,
  toggleFavoriteId,
  updateCartItemQuantity,
  writeStoredCart,
  writeStoredFavorites,
} from "@/lib/commerce/storage";
import type { StoredCartItem } from "@/types/commerce";

type CommerceContextValue = {
  cart: StoredCartItem[];
  favoriteProductIds: string[];
  hydrated: boolean;
  itemCount: number;
  storageError: string | null;
  addItem: (item: StoredCartItem) => boolean;
  updateQuantity: (
    productId: string,
    variationId: string,
    quantity: number,
  ) => boolean;
  removeItem: (productId: string, variationId: string) => boolean;
  clearCart: () => boolean;
  toggleFavorite: (productId: string) => boolean;
  removeFavorites: (productIds: string[]) => boolean;
  isFavorite: (productId: string) => boolean;
};

const CommerceContext = createContext<CommerceContextValue | null>(null);

const serverCommerceSnapshot: CommerceContextValue = {
  cart: [],
  favoriteProductIds: [],
  hydrated: false,
  itemCount: 0,
  storageError: null,
  addItem: () => false,
  updateQuantity: () => false,
  removeItem: () => false,
  clearCart: () => false,
  toggleFavorite: () => false,
  removeFavorites: () => false,
  isFavorite: () => false,
};

export function CommerceProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<StoredCartItem[]>([]);
  const [favoriteProductIds, setFavoriteProductIds] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    const synchronize = () => {
      try {
        const state = readStoredCommerceState(window.localStorage);
        setCart(state.cart);
        setFavoriteProductIds(state.favoriteProductIds);
        setStorageError(null);
      } catch {
        setStorageError("O navegador bloqueou o armazenamento local.");
      } finally {
        setHydrated(true);
      }
    };
    synchronize();
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === CART_STORAGE_KEY ||
        event.key === FAVORITES_STORAGE_KEY ||
        event.key === null
      ) {
        synchronize();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const commitCart = useCallback((next: StoredCartItem[]): boolean => {
    try {
      const persisted = writeStoredCart(window.localStorage, next);
      setCart(persisted);
      setStorageError(null);
      return true;
    } catch {
      setStorageError("Não foi possível salvar o carrinho neste navegador.");
      return false;
    }
  }, []);

  const commitFavorites = useCallback((next: string[]): boolean => {
    try {
      const persisted = writeStoredFavorites(window.localStorage, next);
      setFavoriteProductIds(persisted);
      setStorageError(null);
      return true;
    } catch {
      setStorageError("Não foi possível salvar os favoritos neste navegador.");
      return false;
    }
  }, []);

  const value = useMemo<CommerceContextValue>(
    () => ({
      cart,
      favoriteProductIds,
      hydrated,
      itemCount: cart.reduce((total, item) => total + item.quantity, 0),
      storageError,
      addItem: (item) => commitCart(addCartItem(cart, item)),
      updateQuantity: (productId, variationId, quantity) =>
        commitCart(
          updateCartItemQuantity(cart, productId, variationId, quantity),
        ),
      removeItem: (productId, variationId) =>
        commitCart(removeCartItem(cart, productId, variationId)),
      clearCart: () => commitCart([]),
      toggleFavorite: (productId) =>
        commitFavorites(toggleFavoriteId(favoriteProductIds, productId)),
      removeFavorites: (productIds) => {
        const removed = new Set(productIds);
        return commitFavorites(
          favoriteProductIds.filter((id) => !removed.has(id)),
        );
      },
      isFavorite: (productId) => favoriteProductIds.includes(productId),
    }),
    [
      cart,
      commitCart,
      commitFavorites,
      favoriteProductIds,
      hydrated,
      storageError,
    ],
  );

  return (
    <CommerceContext.Provider value={value}>
      {children}
    </CommerceContext.Provider>
  );
}

export function useCommerce(): CommerceContextValue {
  return useContext(CommerceContext) ?? serverCommerceSnapshot;
}
