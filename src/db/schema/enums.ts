import { pgEnum } from "drizzle-orm/pg-core";

export const productPublicationStatus = pgEnum("product_publication_status", [
  "draft",
  "published",
  "archived",
]);

export type ProductPublicationStatus =
  (typeof productPublicationStatus.enumValues)[number];

export const financialConfigurationStatus = pgEnum(
  "financial_configuration_status",
  ["draft", "approved"],
);
export const financialChargeKind = pgEnum("financial_charge_kind", [
  "payment_fee",
  "tax",
]);
export const financialIncidenceBase = pgEnum("financial_incidence_base", [
  "commercial_base",
  "final_merchandise",
  "shipping",
  "transaction_total",
]);
export const financialApplicationScope = pgEnum("financial_application_scope", [
  "per_item",
  "per_order",
]);
export const financialPricingStatus = pgEnum("financial_pricing_status", [
  "incomplete",
  "pending_validation",
  "validated",
]);

export type FinancialChargeKind =
  (typeof financialChargeKind.enumValues)[number];
export type FinancialIncidenceBase =
  (typeof financialIncidenceBase.enumValues)[number];
export type FinancialApplicationScope =
  (typeof financialApplicationScope.enumValues)[number];

export const mediaAssetStatus = pgEnum("media_asset_status", [
  "pending",
  "ready",
  "failed",
  "delete_pending",
  "orphaned",
]);

export const mediaVariantKind = pgEnum("media_variant_kind", [
  "admin_thumbnail",
  "card",
  "gallery",
  "large",
  "artist_profile",
  "presentation",
]);

export const artistImageRole = pgEnum("artist_image_role", [
  "profile",
  "presentation",
]);

export type MediaAssetStatus = (typeof mediaAssetStatus.enumValues)[number];
export type MediaVariantKind = (typeof mediaVariantKind.enumValues)[number];
export type ArtistImageRole = (typeof artistImageRole.enumValues)[number];

export const orderStatus = pgEnum("order_status", [
  "initiated",
  "awaiting_payment",
  "paid",
  "cancelled",
  "expired",
  "preparing_shipment",
  "shipped",
  "delivered",
]);

export const stockReservationStatus = pgEnum("stock_reservation_status", [
  "active",
  "consumed",
  "released",
  "expired",
]);

export const orderIdempotencyOperation = pgEnum("order_idempotency_operation", [
  "create_order",
  "cancel_order",
  "expire_order",
  "confirm_payment",
]);

export type OrderStatus = (typeof orderStatus.enumValues)[number];
export type StockReservationStatus =
  (typeof stockReservationStatus.enumValues)[number];
export type OrderIdempotencyOperation =
  (typeof orderIdempotencyOperation.enumValues)[number];

export const paymentAttemptStatus = pgEnum("payment_attempt_status", [
  "creating_preference",
  "preference_created",
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "refunded",
  "disputed",
  "failed",
  "reconciliation_required",
]);

export const paymentWebhookProcessingStatus = pgEnum(
  "payment_webhook_processing_status",
  ["received", "processed", "ignored", "failed", "reconciliation_required"],
);

export const paymentStatusSource = pgEnum("payment_status_source", [
  "preference",
  "webhook",
  "reconciliation",
]);

export type PaymentAttemptStatus =
  (typeof paymentAttemptStatus.enumValues)[number];
export type PaymentWebhookProcessingStatus =
  (typeof paymentWebhookProcessingStatus.enumValues)[number];
export type PaymentStatusSource =
  (typeof paymentStatusSource.enumValues)[number];
