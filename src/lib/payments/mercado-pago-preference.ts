import "server-only";

import {
  MercadoPagoApiError,
  type MercadoPagoClient,
} from "./mercado-pago-client";
import {
  claimMercadoPagoPreference,
  completePaymentPreference,
  failPaymentPreference,
  findPaymentAttemptByReference,
  type PaymentDatabase,
  PaymentOperationError,
} from "./repository";
import type { MercadoPagoPreferenceInput } from "./types";

export async function prepareMercadoPagoPreference(
  db: PaymentDatabase,
  provider: Pick<
    MercadoPagoClient,
    "findPreferenceByExternalReference" | "createPreference"
  >,
  input: MercadoPagoPreferenceInput,
) {
  const read = () =>
    findPaymentAttemptByReference(db, input.orderId, input.paymentAttemptId);
  const current = await read();
  if (!current)
    throw new PaymentOperationError(
      "INVALID_ORDER",
      "Pagamento indisponível para este pedido.",
    );
  if (current.preferenceId && current.checkoutUrl) {
    return {
      id: current.preferenceId,
      checkoutUrl: current.checkoutUrl,
      idempotent: true,
    };
  }
  if (
    current.status !== "creating_preference" ||
    current.expiresAt <= new Date()
  ) {
    throw new PaymentOperationError(
      "INVALID_ORDER",
      "O pedido não está pronto para pagamento.",
    );
  }
  const recovered = await provider.findPreferenceByExternalReference(
    input.orderId,
    current.id,
  );
  if (recovered) {
    await completePaymentPreference(db, current.id, recovered);
    return { ...recovered, idempotent: true };
  }
  if (!(await claimMercadoPagoPreference(db, input.orderId, current.id))) {
    const saved = await read();
    if (saved?.preferenceId && saved.checkoutUrl) {
      return {
        id: saved.preferenceId,
        checkoutUrl: saved.checkoutUrl,
        idempotent: true,
      };
    }
    throw new PaymentOperationError(
      "CONFLICT",
      "A confirmação da preferência ainda está pendente.",
    );
  }
  try {
    const preference = await provider.createPreference(input);
    await completePaymentPreference(db, current.id, preference);
    return { ...preference, idempotent: false };
  } catch (error) {
    if (
      error instanceof MercadoPagoApiError &&
      error.code === "AUTHENTICATION_ERROR"
    ) {
      await failPaymentPreference(
        db,
        current.id,
        "PROVIDER_AUTHENTICATION_REJECTED",
      );
    }
    throw error;
  }
}
