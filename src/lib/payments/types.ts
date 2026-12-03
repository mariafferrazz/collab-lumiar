import type { PaymentAttemptStatus } from "@/db/schema/enums";

export type MercadoPagoEnvironment = "test" | "production";

export type MercadoPagoPreferenceItem = {
  id: string;
  title: string;
  quantity: number;
  unitPriceInCents: number;
};

export type MercadoPagoPreferenceInput = {
  orderId: string;
  paymentAttemptId: string;
  idempotencyKey: string;
  payerEmail: string;
  items: MercadoPagoPreferenceItem[];
  shippingAmountInCents: number;
  expiresAt: Date;
  returnBaseUrl: string;
};

export type MercadoPagoPreference = {
  id: string;
  checkoutUrl: string;
};

export type VerifiedMercadoPagoPayment = {
  id: string;
  externalReference: string;
  paymentAttemptReference: string | null;
  status: string;
  statusDetail: string | null;
  normalizedStatus: PaymentAttemptStatus;
  amountInCents: number;
  currency: string;
  collectorId: string;
  liveMode: boolean;
  paymentMethodId: string | null;
  paymentTypeId: string | null;
  actualPaymentFeeInCents: number | null;
  sellerDeductions?: MercadoPagoSellerDeductions;
  netReceivedInCents: number | null;
  refundedAmountInCents: number | null;
  moneyReleaseStatus: string | null;
  moneyReleaseDate: Date | null;
  observedAt: Date;
  payloadSha256: string;
};

export type MercadoPagoWebhookNotification = {
  providerEventId: string;
  resourceId: string;
  type: "payment";
  action: string;
  liveMode: boolean;
};

export type PaymentDisplay = {
  status: PaymentAttemptStatus;
  providerStatus: string | null;
  providerStatusDetail: string | null;
  paymentMethodId: string | null;
  paymentTypeId: string | null;
  providerPaymentId: string | null;
  updatedAt: Date;
};

export const PAYMENT_STATUS_LABELS: Record<PaymentAttemptStatus, string> = {
  creating_preference: "Preparando pagamento",
  preference_created: "Checkout disponível",
  pending: "Pagamento pendente",
  approved: "Pagamento aprovado",
  rejected: "Pagamento rejeitado",
  cancelled: "Pagamento cancelado",
  refunded: "Pagamento reembolsado",
  disputed: "Pagamento em contestação",
  failed: "Falha na preparação",
  reconciliation_required: "Revisão necessária",
};

export interface MercadoPagoSellerDeductions {
  paymentFeeInCents: number | null;
  withholdingInCents: number | null;
  refundedAmountInCents: number | null;
  needsReview: boolean;
}
