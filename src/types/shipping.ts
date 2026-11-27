import type { StoredCartItem } from "@/types/commerce";

export type ShippingQuoteRequest = {
  postalCode: string;
  items: StoredCartItem[];
};

export type ShippingQuoteOption = {
  id: string;
  serviceName: string;
  carrierName: string;
  priceInCents: number;
  deliveryTimeInDays: number;
  packageCount: number;
};

export type ShippingQuoteResponse = {
  destinationPostalCode: string;
  quotedAt: string;
  expiresAt: string;
  requiresRevalidation: true;
  options: ShippingQuoteOption[];
};

export type ShippingQuoteErrorResponse = {
  error: string;
  code:
    | "INVALID_REQUEST"
    | "RATE_LIMITED"
    | "SHIPPING_UNAVAILABLE"
    | "SERVICE_UNAVAILABLE";
};
