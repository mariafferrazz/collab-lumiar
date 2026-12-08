import { createHash } from "node:crypto";

import { readMercadoPagoSellerDeductions } from "@/lib/payments/seller-deductions";
import type {
  MercadoPagoEnvironment,
  MercadoPagoPreference,
  MercadoPagoPreferenceInput,
  VerifiedMercadoPagoPayment,
} from "@/lib/payments/types";

const API_BASE_URL = "https://api.mercadopago.com";
const SELLER_IDENTITY_URL = "https://api.mercadolibre.com/users/me";
const CHECKOUT_HOST_PATTERN = /(^|\.)mercadopago\.com(?:\.br)?$/iu;

export class MercadoPagoApiError extends Error {
  constructor(
    public readonly code:
      | "AUTHENTICATION_ERROR"
      | "INVALID_RESPONSE"
      | "PROVIDER_ERROR"
      | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
    this.name = "MercadoPagoApiError";
  }
}

function moneyInCents(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && Math.abs(cents / 100 - value) < 1e-9
    ? cents
    : null;
}

function nonnegativeMoneyInCents(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && Math.abs(cents / 100 - value) < 1e-9
    ? cents
    : null;
}

function optionalDate(value: unknown): Date | null {
  const text = optionalText(value, 80);
  if (!text) return null;
  const result = new Date(text);
  return Number.isNaN(result.getTime()) ? null : result;
}

function paymentFeeInCents(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  let total = 0;
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") return null;
    const amount = nonnegativeMoneyInCents(
      (candidate as Record<string, unknown>).amount,
    );
    if (amount === null) return null;
    total += amount;
  }
  return Number.isSafeInteger(total) ? total : null;
}

export function mercadoPagoCheckoutUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return null;
    const host = url.hostname;
    const allowed =
      CHECKOUT_HOST_PATTERN.test(host) && !host.split(".").includes("sandbox");
    return allowed ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizedStatus(status: string) {
  switch (status) {
    case "approved":
      return "approved" as const;
    case "pending":
    case "in_process":
    case "authorized":
      return "pending" as const;
    case "rejected":
      return "rejected" as const;
    case "cancelled":
      return "cancelled" as const;
    case "refunded":
      return "refunded" as const;
    case "charged_back":
    case "in_mediation":
      return "disputed" as const;
    default:
      return "reconciliation_required" as const;
  }
}

function identifier(value: unknown): string | null {
  if (
    (typeof value === "string" || typeof value === "number") &&
    /^[A-Za-z0-9_-]{1,160}$/u.test(String(value))
  ) {
    return String(value);
  }
  return null;
}

function optionalText(value: unknown, maximum: number): string | null {
  return typeof value === "string" && value.trim() && value.length <= maximum
    ? value.trim()
    : null;
}

function parsePayment(rawBody: string): VerifiedMercadoPagoPayment {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    throw new MercadoPagoApiError(
      "INVALID_RESPONSE",
      "O provedor retornou um pagamento inválido.",
    );
  }
  if (!value || typeof value !== "object") {
    throw new MercadoPagoApiError(
      "INVALID_RESPONSE",
      "O provedor retornou um pagamento inválido.",
    );
  }
  const payment = value as Record<string, unknown>;
  const metadata =
    payment.metadata && typeof payment.metadata === "object"
      ? (payment.metadata as Record<string, unknown>)
      : undefined;
  const transactionDetails =
    payment.transaction_details &&
    typeof payment.transaction_details === "object"
      ? (payment.transaction_details as Record<string, unknown>)
      : undefined;
  const id = identifier(payment.id);
  const externalReference = identifier(payment.external_reference);
  const status = optionalText(payment.status, 60);
  const amountInCents = moneyInCents(payment.transaction_amount);
  const collectorId = identifier(payment.collector_id);
  const liveMode = payment.live_mode;
  const observedAtValue =
    optionalText(payment.date_last_updated, 80) ??
    optionalText(payment.date_approved, 80);
  const observedAt = observedAtValue ? new Date(observedAtValue) : new Date();
  if (
    !id ||
    !externalReference ||
    !status ||
    amountInCents === null ||
    payment.currency_id !== "BRL" ||
    !collectorId ||
    typeof liveMode !== "boolean" ||
    Number.isNaN(observedAt.getTime())
  ) {
    throw new MercadoPagoApiError(
      "INVALID_RESPONSE",
      "O provedor retornou um pagamento incompleto.",
    );
  }
  return {
    id,
    externalReference,
    paymentAttemptReference: identifier(metadata?.collab_payment_attempt_id),
    status,
    statusDetail: optionalText(payment.status_detail, 120),
    normalizedStatus: normalizedStatus(status),
    amountInCents,
    currency: "BRL",
    collectorId,
    liveMode,
    paymentMethodId: optionalText(payment.payment_method_id, 80),
    paymentTypeId: optionalText(payment.payment_type_id, 80),
    actualPaymentFeeInCents: paymentFeeInCents(payment.fee_details),
    sellerDeductions: readMercadoPagoSellerDeductions(payment, collectorId),
    netReceivedInCents: nonnegativeMoneyInCents(
      transactionDetails?.net_received_amount,
    ),
    refundedAmountInCents: nonnegativeMoneyInCents(payment.amount_refunded),
    moneyReleaseStatus: optionalText(payment.money_release_status, 60),
    moneyReleaseDate: optionalDate(payment.money_release_date),
    observedAt,
    payloadSha256: createHash("sha256").update(rawBody).digest("hex"),
  };
}

function preferencePayload(
  input: MercadoPagoPreferenceInput,
  environment: MercadoPagoEnvironment,
) {
  const returnRoot = new URL(input.returnBaseUrl);
  const returnUrl = (status: "sucesso" | "pendente" | "falha") =>
    new URL(`/pagamento/retorno/${status}`, returnRoot).toString();
  return {
    external_reference: input.orderId,
    metadata: {
      collab_order_id: input.orderId,
      collab_payment_attempt_id: input.paymentAttemptId,
    },
    items: input.items.map((item) => ({
      id: item.id,
      title: item.title,
      currency_id: "BRL",
      quantity: item.quantity,
      unit_price: item.unitPriceInCents / 100,
    })),
    shipments: {
      cost: input.shippingAmountInCents / 100,
      mode: "not_specified",
    },
    ...(environment === "production"
      ? { payer: { email: input.payerEmail } }
      : {}),
    expires: true,
    expiration_date_to: input.expiresAt.toISOString(),
    back_urls: {
      success: returnUrl("sucesso"),
      pending: returnUrl("pendente"),
      failure: returnUrl("falha"),
    },
    auto_return: "approved",
    notification_url: new URL(
      "/api/webhooks/mercado-pago",
      returnRoot,
    ).toString(),
  };
}

export class MercadoPagoClient {
  constructor(
    private readonly environment: MercadoPagoEnvironment,
    private readonly accessToken: string,
    private readonly fetchImplementation: typeof fetch = fetch,
    private readonly expectedCollectorId?: string,
  ) {
    if (!accessToken.trim()) {
      throw new MercadoPagoApiError(
        "AUTHENTICATION_ERROR",
        "A credencial do Mercado Pago está ausente.",
      );
    }
  }

  async assertSeller(): Promise<void> {
    const response = await this.request(SELLER_IDENTITY_URL);
    const body = await this.json(response);
    const seller =
      body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    if (
      !this.expectedCollectorId ||
      identifier(seller.id) !== this.expectedCollectorId ||
      !Array.isArray(seller.tags) ||
      !seller.tags.every((tag) => typeof tag === "string") ||
      seller.tags.includes("test_user") !== (this.environment === "test")
    ) {
      throw new MercadoPagoApiError(
        "AUTHENTICATION_ERROR",
        "O vendedor do Mercado Pago não corresponde à conta e ao ambiente autorizados.",
      );
    }
  }

  async createPreference(
    input: MercadoPagoPreferenceInput,
  ): Promise<MercadoPagoPreference> {
    const response = await this.request("/checkout/preferences", {
      method: "POST",
      headers: { "X-Idempotency-Key": input.idempotencyKey },
      body: JSON.stringify(preferencePayload(input, this.environment)),
    });
    const body = await this.json(response);
    if (!body || typeof body !== "object") {
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "O provedor não retornou uma preferência válida.",
      );
    }
    const value = body as Record<string, unknown>;
    const id = identifier(value.id);
    const url = mercadoPagoCheckoutUrl(value.init_point);
    if (!id || !url || !this.matchesCollector(value.collector_id)) {
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "O provedor não retornou um checkout válido.",
      );
    }
    return { id, checkoutUrl: url };
  }

  async findPreferenceByExternalReference(
    externalReference: string,
    paymentAttemptId?: string,
  ): Promise<MercadoPagoPreference | null> {
    const query = new URLSearchParams({
      external_reference: externalReference,
    });
    const response = await this.request(
      `/checkout/preferences/search?${query.toString()}`,
    );
    const body = await this.json(response);
    const search =
      body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const results = search.elements;
    if (Array.isArray(results) && results.length === 0 && search.total === 0)
      return null;
    if (!Array.isArray(results) || results.length !== 1 || search.total !== 1) {
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "O provedor retornou uma busca de preferências ambígua.",
      );
    }
    const candidate = results[0];
    const id =
      candidate && typeof candidate === "object"
        ? identifier((candidate as Record<string, unknown>).id)
        : null;
    if (!id)
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "A preferência encontrada não tem um identificador válido.",
      );
    const detail = await this.json(
      await this.request(`/checkout/preferences/${encodeURIComponent(id)}`),
    );
    const value =
      detail && typeof detail === "object"
        ? (detail as Record<string, unknown>)
        : {};
    const metadata =
      value.metadata && typeof value.metadata === "object"
        ? (value.metadata as Record<string, unknown>)
        : {};
    const url = mercadoPagoCheckoutUrl(value.init_point);
    if (
      !url ||
      !this.matchesCollector(value.collector_id) ||
      value.id !== id ||
      value.external_reference !== externalReference ||
      (paymentAttemptId &&
        (metadata.collab_order_id !== externalReference ||
          metadata.collab_payment_attempt_id !== paymentAttemptId))
    ) {
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "A preferência encontrada não corresponde ao pedido.",
      );
    }
    return { id, checkoutUrl: url };
  }

  async getPayment(paymentId: string): Promise<VerifiedMercadoPagoPayment> {
    const id = identifier(paymentId);
    if (!id) {
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "Identificador de pagamento inválido.",
      );
    }
    const response = await this.request(
      `/v1/payments/${encodeURIComponent(id)}`,
    );
    const rawBody = await response.text();
    return parsePayment(rawBody);
  }

  private matchesCollector(value: unknown): boolean {
    return (
      !this.expectedCollectorId ||
      identifier(value) === this.expectedCollectorId
    );
  }

  private async request(path: string, init: RequestInit = {}) {
    const response = await this.fetchImplementation(
      new URL(path, API_BASE_URL),
      {
        ...init,
        redirect: "error",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
          ...init.headers,
        },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (response.status === 401 || response.status === 403) {
      throw new MercadoPagoApiError(
        "AUTHENTICATION_ERROR",
        "O Mercado Pago recusou a autenticação.",
      );
    }
    if (response.status === 429) {
      throw new MercadoPagoApiError(
        "RATE_LIMITED",
        "O Mercado Pago limitou temporariamente as solicitações.",
      );
    }
    if (!response.ok) {
      throw new MercadoPagoApiError(
        "PROVIDER_ERROR",
        "O Mercado Pago não concluiu a operação.",
      );
    }
    return response;
  }

  private async json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new MercadoPagoApiError(
        "INVALID_RESPONSE",
        "O Mercado Pago retornou uma resposta inválida.",
      );
    }
  }
}
