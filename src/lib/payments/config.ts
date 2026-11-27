import type { MercadoPagoEnvironment } from "@/lib/payments/types";

export class MercadoPagoConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MercadoPagoConfigurationError";
  }
}

export type MercadoPagoConfiguration = {
  environment: MercadoPagoEnvironment;
  accessToken: string;
  webhookSecret: string;
  expectedCollectorId: string;
  returnBaseUrl: string;
  checkoutEnabled: boolean;
};

function required(
  environment: Record<string, string | undefined>,
  name: string,
): string {
  const value = environment[name]?.trim();
  if (!value) {
    throw new MercadoPagoConfigurationError(
      `Configuração obrigatória ausente: ${name}.`,
    );
  }
  return value;
}

function secureBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MercadoPagoConfigurationError(
      "A URL pública de pagamentos é inválida.",
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    !url.hostname.includes(".")
  ) {
    throw new MercadoPagoConfigurationError(
      "A URL pública de pagamentos deve usar HTTPS e domínio válido.",
    );
  }
  return new URL("/", url).toString();
}

export function resolveMercadoPagoConfiguration(
  environment: Record<string, string | undefined>,
): MercadoPagoConfiguration {
  const selected = required(environment, "MERCADO_PAGO_ENVIRONMENT");
  if (selected !== "test" && selected !== "production") {
    throw new MercadoPagoConfigurationError(
      "MERCADO_PAGO_ENVIRONMENT deve ser test ou production.",
    );
  }
  if (
    (selected === "production" && environment.NODE_ENV !== "production") ||
    (selected === "test" && environment.NODE_ENV === "production")
  ) {
    throw new MercadoPagoConfigurationError(
      "O ambiente do Mercado Pago não corresponde ao ambiente da aplicação.",
    );
  }
  const expectedCollectorId = required(
    environment,
    "MERCADO_PAGO_COLLECTOR_ID",
  );
  if (!/^[A-Za-z0-9_-]{1,80}$/u.test(expectedCollectorId)) {
    throw new MercadoPagoConfigurationError(
      "O identificador da conta recebedora é inválido.",
    );
  }
  return {
    environment: selected,
    accessToken: required(environment, "MERCADO_PAGO_ACCESS_TOKEN"),
    webhookSecret: required(environment, "MERCADO_PAGO_WEBHOOK_SECRET"),
    expectedCollectorId,
    returnBaseUrl: secureBaseUrl(
      required(environment, "MERCADO_PAGO_RETURN_BASE_URL"),
    ),
    checkoutEnabled:
      environment.MERCADO_PAGO_CHECKOUT_ENABLED?.trim() === "true",
  };
}
