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
  "artist_logo",
]);

export const artistImageRole = pgEnum("artist_image_role", [
  "profile",
  "presentation",
  "logo",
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

export const financialReconciliationStatus = pgEnum(
  "financial_reconciliation_status",
  ["pending", "reconciled", "review_required", "blocked", "reversed"],
);

export const financialOperationalEventKind = pgEnum(
  "financial_operational_event_kind",
  [
    "payment_approved",
    "funds_received",
    "funds_available",
    "payment_fee",
    "tax",
    "refund",
    "chargeback",
    "cancellation",
    "adjustment",
    "reconciliation",
    "payout",
  ],
);

export const financialOperationalEventSource = pgEnum(
  "financial_operational_event_source",
  ["provider_webhook", "provider_query", "admin"],
);

export const financialBeneficiaryKind = pgEnum("financial_beneficiary_kind", [
  "artist",
  "owner",
  "organizer",
]);

export const financialPayableStatus = pgEnum("financial_payable_status", [
  "forecast",
  "pending_reconciliation",
  "eligible",
  "partially_paid",
  "paid",
  "blocked",
  "reversed",
]);

export type FinancialReconciliationStatus =
  (typeof financialReconciliationStatus.enumValues)[number];
export type FinancialOperationalEventKind =
  (typeof financialOperationalEventKind.enumValues)[number];
export type FinancialOperationalEventSource =
  (typeof financialOperationalEventSource.enumValues)[number];
export type FinancialBeneficiaryKind =
  (typeof financialBeneficiaryKind.enumValues)[number];
export type FinancialPayableStatus =
  (typeof financialPayableStatus.enumValues)[number];

export const fiscalConfigurationStatus = pgEnum("fiscal_configuration_status", [
  "incomplete",
  "pending_accounting_validation",
  "validated",
]);

export const fiscalIssuerEnvironment = pgEnum("fiscal_issuer_environment", [
  "disabled",
  "homologation",
  "production",
]);

export const fiscalDocumentType = pgEnum("fiscal_document_type", [
  "nfe",
  "nfce",
  "nfse",
  "other",
]);

export const fiscalDocumentStatus = pgEnum("fiscal_document_status", [
  "draft",
  "pending_submission",
  "submitted",
  "authorized",
  "rejected",
  "cancellation_pending",
  "cancelled",
  "error",
]);

export const fiscalDocumentEventKind = pgEnum("fiscal_document_event_kind", [
  "draft_created",
  "submission_requested",
  "submitted",
  "authorized",
  "rejected",
  "cancellation_requested",
  "cancelled",
  "error",
  "file_registered",
]);

export const fiscalDocumentEventSource = pgEnum(
  "fiscal_document_event_source",
  ["admin", "issuer"],
);

export type FiscalConfigurationStatus =
  (typeof fiscalConfigurationStatus.enumValues)[number];
export type FiscalIssuerEnvironment =
  (typeof fiscalIssuerEnvironment.enumValues)[number];
export type FiscalDocumentType = (typeof fiscalDocumentType.enumValues)[number];
export type FiscalDocumentStatus =
  (typeof fiscalDocumentStatus.enumValues)[number];
export type FiscalDocumentEventKind =
  (typeof fiscalDocumentEventKind.enumValues)[number];
export type FiscalDocumentEventSource =
  (typeof fiscalDocumentEventSource.enumValues)[number];

export const emailNotificationKinds = [
  "order_awaiting_payment",
  "payment_confirmed",
  "payment_not_completed",
  "order_preparing",
  "order_shipped",
  "order_delivered",
  "order_cancelled",
  "refund_confirmed",
] as const;

export const WHATSAPP_PAYMENT_NOTIFICATION_KINDS = [
  "payment_confirmed_whatsapp_1",
  "payment_confirmed_whatsapp_2",
] as const;

export const TIKTOK_NOTIFICATION_KINDS = [
  "tiktok_order_eligible",
  "tiktok_order_cancelled",
  "tiktok_dispatch_due",
  "tiktok_collection_due",
  "tiktok_inventory_divergence",
  "tiktok_sync_failure",
  "tiktok_authorization_expiring",
] as const;

export type TikTokNotificationKind = (typeof TIKTOK_NOTIFICATION_KINDS)[number];

export function isTikTokNotificationKind(
  kind: string,
): kind is TikTokNotificationKind {
  return TIKTOK_NOTIFICATION_KINDS.some((value) => value === kind);
}

export const transactionalEmailKind = pgEnum("transactional_email_kind", [
  ...emailNotificationKinds,
  ...WHATSAPP_PAYMENT_NOTIFICATION_KINDS,
  ...TIKTOK_NOTIFICATION_KINDS,
]);

export const transactionalEmailStatus = pgEnum("transactional_email_status", [
  "pending",
  "processing",
  "retry_scheduled",
  "accepted",
  "failed",
  "reconciliation_required",
  "suppressed",
]);

export const transactionalEmailAttemptResult = pgEnum(
  "transactional_email_attempt_result",
  ["accepted", "temporary_failure", "permanent_failure", "ambiguous"],
);

export type TransactionalEmailKind = (typeof emailNotificationKinds)[number];
export type TransactionalNotificationKind =
  (typeof transactionalEmailKind.enumValues)[number];
export type TransactionalEmailStatus =
  (typeof transactionalEmailStatus.enumValues)[number];
export type TransactionalEmailAttemptResult =
  (typeof transactionalEmailAttemptResult.enumValues)[number];
