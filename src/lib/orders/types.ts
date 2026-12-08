import type { OrderStatus } from "@/db/schema/enums";
import type { PaymentDisplay } from "@/lib/payments/types";

export interface OrderPreparationItemInput {
  productId: string;
  variationId: string;
  quantity: number;
}

export interface OrderPreparationInput {
  addressId: string;
  idempotencyKey: string;
  items: OrderPreparationItemInput[];
}

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  merchandiseSubtotalInCents: number;
  shippingAmountInCents: number | null;
  totalAmountInCents: number | null;
  reservationExpiresAt: Date | null;
  createdAt: Date;
  payment?: PaymentDisplay | null;
  channel?: "site" | "tiktok_shop";
  externalOrderId?: string;
  externalStatus?: string;
}

export interface OrderItemSnapshot {
  id: string;
  productId: string;
  variationId: string;
  productName: string;
  artistName: string;
  sku: string;
  variationSnapshot: Record<string, unknown>;
  quantity: number;
  unitPriceInCents: number;
  subtotalInCents: number;
  financialPolicyCode: string | null;
  financialPolicyVersion: number | null;
  financialCalculationVersion: string | null;
}

export interface OrderStatusEvent {
  id: string;
  previousStatus: OrderStatus | null;
  nextStatus: OrderStatus;
  source: string;
  createdAt: Date;
}

export interface OrderDetail extends OrderSummary {
  recipientName: string | null;
  postalCode: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  stateCode: string | null;
  countryCode: string;
  items: OrderItemSnapshot[];
  history: OrderStatusEvent[];
}

export interface AdminOrderSummary extends OrderSummary {
  customerName: string | null;
  customerEmail: string | null;
}

export const TIKTOK_ORDER_STATUS_LABELS: Record<string, string> = {
  UNPAID: "Aguardando pagamento",
  ON_HOLD: "Em espera no TikTok",
  AWAITING_SHIPMENT: "Aguardando envio",
  PARTIALLY_SHIPPING: "Envio parcial",
  AWAITING_COLLECTION: "Aguardando coleta",
  IN_TRANSIT: "Em trânsito",
  DELIVERED: "Entregue",
  COMPLETED: "Concluído",
  CANCELLED: "Cancelado",
};

export interface OrderCreationResult {
  orderId: string;
  idempotent: boolean;
}

export interface VerifiedPaymentConfirmation {
  provider: "mercado_pago";
  providerPaymentId: string;
  providerVerified: boolean;
  amountInCents: number;
  idempotencyKey: string;
  verifiedAt: Date;
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  initiated: "Iniciado",
  awaiting_payment: "Aguardando pagamento",
  paid: "Pago",
  cancelled: "Cancelado",
  expired: "Expirado",
  preparing_shipment: "Preparando envio",
  shipped: "Enviado",
  delivered: "Entregue",
};

export class OrderOperationError extends Error {
  constructor(
    public readonly code:
      | "CONFLICT"
      | "IDEMPOTENCY_CONFLICT"
      | "INVALID_INPUT"
      | "INVALID_PRICE"
      | "INVALID_STATUS"
      | "INVALID_VARIATION"
      | "NOT_FOUND"
      | "PAYMENT_UNVERIFIED"
      | "PRODUCT_UNAVAILABLE"
      | "SCHEMA_PENDING"
      | "STOCK_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "OrderOperationError";
  }
}
