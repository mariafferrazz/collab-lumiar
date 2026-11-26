import type {
  PublicProductSummary,
  PublicProductVariation,
} from "@/types/public-catalog";

export type StoredCartItem = {
  productId: string;
  variationId: string;
  quantity: number;
};

export type StoredCommerceState = {
  cart: StoredCartItem[];
  favoriteProductIds: string[];
};

export type PublicCommerceProduct = {
  product: PublicProductSummary;
  variations: PublicProductVariation[];
};

export type ValidatedCartLine = {
  productId: string;
  variationId: string;
  requestedQuantity: number;
  quantity: number;
  status: "available" | "adjusted" | "unavailable";
  message: string | null;
  product: PublicProductSummary | null;
  variation: PublicProductVariation | null;
  unitPriceInCents: number | null;
  subtotalInCents: number;
};

export type CommerceValidationResponse = {
  cart: ValidatedCartLine[];
  favorites: PublicProductSummary[];
  unavailableFavoriteProductIds: string[];
  itemCount: number;
  subtotalInCents: number;
};
