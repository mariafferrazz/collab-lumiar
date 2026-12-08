import type {
  MelhorEnvioVolume,
  ProviderShippingOption,
} from "@/lib/shipping/packing";

const BASE_URLS = {
  sandbox: "https://sandbox.melhorenvio.com.br",
  production: "https://melhorenvio.com.br",
} as const;

export type MelhorEnvioEnvironment = keyof typeof BASE_URLS;

export type OAuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export interface OAuthTokenStore {
  readonly canSave?: boolean;
  load(): Promise<OAuthTokens>;
  save(tokens: OAuthTokens): Promise<void>;
}

export type MelhorEnvioClientConfig = {
  environment: MelhorEnvioEnvironment;
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  appName: string;
  technicalEmail: string;
};

export class MelhorEnvioError extends Error {
  constructor(
    public readonly code:
      | "AUTHENTICATION_REQUIRED"
      | "CONFIGURATION_ERROR"
      | "PROVIDER_ERROR"
      | "RATE_LIMITED"
      | "TOKEN_STORAGE_REQUIRED",
    message: string,
  ) {
    super(message);
    this.name = "MelhorEnvioError";
  }
}

type FetchImplementation = typeof fetch;

function requiredText(value: string, name: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new MelhorEnvioError(
      "CONFIGURATION_ERROR",
      `Configuração ausente: ${name}.`,
    );
  }
  return normalized;
}

function parseMoneyInCents(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value);
  if (!/^\d+(?:\.\d{1,2})?$/u.test(normalized)) return null;
  const [whole, decimals = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

function parsePositiveInteger(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function providerOptions(value: unknown): ProviderShippingOption[] {
  if (!Array.isArray(value)) return [];
  const options: ProviderShippingOption[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Record<string, unknown>;
    const company =
      item.company && typeof item.company === "object"
        ? (item.company as Record<string, unknown>)
        : undefined;
    const id =
      typeof item.id === "number" || typeof item.id === "string"
        ? String(item.id)
        : null;
    const companyId =
      typeof company?.id === "number" || typeof company?.id === "string"
        ? String(company.id)
        : null;
    const serviceName = typeof item.name === "string" ? item.name.trim() : "";
    const carrierName =
      typeof company?.name === "string" ? company.name.trim() : "";
    const priceInCents = parseMoneyInCents(item.custom_price);
    const deliveryTimeInDays = parsePositiveInteger(item.custom_delivery_time);
    if (
      id &&
      companyId &&
      serviceName &&
      carrierName &&
      priceInCents !== null &&
      deliveryTimeInDays !== null &&
      !item.error
    ) {
      options.push({
        id: `${companyId}:${id}`,
        serviceName,
        carrierName,
        priceInCents,
        deliveryTimeInDays,
      });
    }
  }
  return options;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export class MelhorEnvioClient {
  private readonly baseUrl: string;
  private readonly userAgent: string;

  constructor(
    private readonly config: MelhorEnvioClientConfig,
    private readonly tokenStore: OAuthTokenStore,
    private readonly fetchImplementation: FetchImplementation = fetch,
  ) {
    this.baseUrl = BASE_URLS[config.environment];
    this.userAgent = `${requiredText(config.appName, "nome da aplicação")} (${requiredText(config.technicalEmail, "e-mail técnico")})`;
    requiredText(config.clientId, "client ID");
    requiredText(config.clientSecret, "client secret");
  }

  authorizationUrl(state: string): string {
    if (!this.config.redirectUri) {
      throw new MelhorEnvioError(
        "CONFIGURATION_ERROR",
        "URI de redirecionamento OAuth ausente.",
      );
    }
    const url = new URL("/oauth/authorize", this.baseUrl);
    url.search = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      response_type: "code",
      scope: "shipping-calculate",
      state,
    }).toString();
    return url.toString();
  }

  async exchangeAuthorizationCode(code: string): Promise<OAuthTokens> {
    return this.requestTokens({
      grant_type: "authorization_code",
      code: requiredText(code, "código OAuth"),
      redirect_uri: requiredText(
        this.config.redirectUri ?? "",
        "URI de redirecionamento OAuth",
      ),
    });
  }

  async quote(input: {
    originPostalCode: string;
    destinationPostalCode: string;
    volumes: MelhorEnvioVolume[];
  }): Promise<ProviderShippingOption[]> {
    const tokens = await this.tokenStore.load();
    let response = await this.requestQuote(input, tokens.accessToken);
    if (response.status === 401) {
      if (this.tokenStore.canSave === false) {
        throw new MelhorEnvioError(
          "TOKEN_STORAGE_REQUIRED",
          "A renovação exige armazenamento seguro de tokens antes de chamar o provedor.",
        );
      }
      const refreshed = await this.requestTokens({
        grant_type: "refresh_token",
        refresh_token: tokens.refreshToken,
      });
      try {
        await this.tokenStore.save(refreshed);
      } catch {
        throw new MelhorEnvioError(
          "TOKEN_STORAGE_REQUIRED",
          "O token renovado não pôde ser persistido com segurança.",
        );
      }
      response = await this.requestQuote(input, refreshed.accessToken);
    }
    if (response.status === 401 || response.status === 403) {
      throw new MelhorEnvioError(
        "AUTHENTICATION_REQUIRED",
        "A autorização do Melhor Envio precisa ser renovada.",
      );
    }
    if (response.status === 429) {
      throw new MelhorEnvioError(
        "RATE_LIMITED",
        "O provedor limitou temporariamente as cotações.",
      );
    }
    if (!response.ok) {
      throw new MelhorEnvioError(
        "PROVIDER_ERROR",
        "O Melhor Envio não concluiu a cotação.",
      );
    }
    return providerOptions(await readJson(response));
  }

  private requestQuote(
    input: {
      originPostalCode: string;
      destinationPostalCode: string;
      volumes: MelhorEnvioVolume[];
    },
    accessToken: string,
  ) {
    return this.fetchImplementation(
      new URL("/api/v2/me/shipment/calculate", this.baseUrl),
      {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${requiredText(accessToken, "access token")}`,
          "Content-Type": "application/json",
          "User-Agent": this.userAgent,
        },
        body: JSON.stringify({
          from: { postal_code: input.originPostalCode },
          to: { postal_code: input.destinationPostalCode },
          volumes: input.volumes,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
  }

  private async requestTokens(
    grant: Record<string, string>,
  ): Promise<OAuthTokens> {
    const response = await this.fetchImplementation(
      new URL("/oauth/token", this.baseUrl),
      {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": this.userAgent,
        },
        body: new URLSearchParams({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          ...grant,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const body = await readJson(response);
    if (!response.ok || !body || typeof body !== "object") {
      throw new MelhorEnvioError(
        "AUTHENTICATION_REQUIRED",
        "Não foi possível renovar a autorização do Melhor Envio.",
      );
    }
    const data = body as Record<string, unknown>;
    if (
      typeof data.access_token !== "string" ||
      !data.access_token ||
      typeof data.refresh_token !== "string" ||
      !data.refresh_token
    ) {
      throw new MelhorEnvioError(
        "AUTHENTICATION_REQUIRED",
        "O provedor retornou tokens OAuth inválidos.",
      );
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
    };
  }
}
