import type { OrderPreparationInput } from "@/lib/orders/types";
import { validateOrderPreparationInput } from "@/lib/orders/validation";
import type {
  MercadoPagoWebhookNotification,
  VerifiedMercadoPagoPayment,
} from "@/lib/payments/types";

export type CheckoutPreparationInput = OrderPreparationInput & {
  shippingOptionId: string;
};

type CheckoutValidation =
  | { success: true; data: CheckoutPreparationInput }
  | { success: false; message: string };

export function validateCheckoutPreparation(
  value: unknown,
): CheckoutValidation {
  if (!value || typeof value !== "object") {
    return { success: false, message: "Dados do checkout inválidos." };
  }
  const input = value as Record<string, unknown>;
  const order = validateOrderPreparationInput(input);
  if (!order.success) return order;
  if (
    typeof input.shippingOptionId !== "string" ||
    !/^[A-Za-z0-9:_-]{1,160}$/u.test(input.shippingOptionId)
  ) {
    return { success: false, message: "Selecione uma entrega válida." };
  }
  return {
    success: true,
    data: { ...order.data, shippingOptionId: input.shippingOptionId },
  };
}

export function verifiedPaymentMatchesExpectations(input: {
  payment: VerifiedMercadoPagoPayment;
  notification: MercadoPagoWebhookNotification;
  expectedLiveMode: boolean;
  expectedCollectorId: string;
  expectedAmountInCents: number;
}): boolean {
  return (
    input.payment.liveMode === input.expectedLiveMode &&
    input.notification.liveMode === input.expectedLiveMode &&
    input.payment.collectorId === input.expectedCollectorId &&
    input.payment.amountInCents === input.expectedAmountInCents &&
    input.payment.currency === "BRL"
  );
}

export function isLatePayment(
  reservationExpiresAt: Date,
  observedAt: Date,
): boolean {
  return reservationExpiresAt <= observedAt;
}
