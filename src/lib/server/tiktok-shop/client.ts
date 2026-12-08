import "server-only";

import { createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  getOptionalServerEnvironmentVariable,
  getRequiredServerEnvironmentVariable,
} from "@/lib/server/env";
import { sendHttps } from "./https-transport";
import {
  operations,
  type TikTokShopOperation,
  type TikTokShopReadOperation,
} from "./operations";

const API_ORIGIN = "https://open-api.tiktokglobalshop.com";
const AUTH_ORIGIN = "https://auth.tiktok-shops.com";
const SELLER_AUTHORIZATION_URL =
  "https://services.tiktokshop.com/open/authorize";
const REQUEST_TIMEOUT_MS = 10_000;
const REQUEST_INTERVAL_MS = 200;
const MAX_RATE_LIMIT_WAIT_MS = 5_000;
const MAX_RETRY_WAIT_MS = 5_000;
const MAX_READ_ATTEMPTS = 3;
const RETRYABLE_HTTP_STATUS = new Set([408, 500, 502, 503, 504]);
const RESERVED_QUERY_KEYS = new Set([
  "access_token",
  "app_key",
  "app_secret",
  "auth_code",
  "refresh_token",
  "sign",
  "timestamp",
]);

const messages = {
  disabled: "A integração TikTok Shop está desativada.",
  invalid_request: "A requisição TikTok Shop contém parâmetros inválidos.",
  invalid_response: "O TikTok Shop retornou uma resposta inválida.",
  authentication: "O TikTok Shop recusou a autenticação.",
  rate_limited: "O limite de requisições do TikTok Shop foi atingido.",
  timeout: "A solicitação ao TikTok Shop excedeu o tempo limite.",
  network: "Falha de comunicação com o TikTok Shop.",
  unavailable: "O TikTok Shop está temporariamente indisponível.",
  rejected: "O TikTok Shop rejeitou a requisição.",
  pagination:
    "A paginação do TikTok Shop excedeu o limite ou repetiu um cursor.",
};

export class TikTokShopError extends Error {
  constructor(
    readonly kind: keyof typeof messages,
    readonly details: {
      status?: number;
      code?: number;
      requestId?: string;
      retryAfterMs?: number;
    } = {},
  ) {
    super(messages[kind]);
    this.name = "TikTokShopError";
  }
}

type QueryValue = string | number | boolean | undefined;
type Query = Readonly<Record<string, QueryValue>>;
type JsonBody = Readonly<Record<string, unknown>>;

interface RequestOptions {
  accessToken: string;
  params?: Readonly<Record<string, string>>;
  query?: Query;
  body?: JsonBody | FormData;
}

interface PaginationOptions extends RequestOptions {
  query: Query & { page_size: number; page_token?: string };
  maxPages?: number;
}

interface ApiResult<Data> {
  data: Data;
  requestId?: string;
}

interface SellerTokens {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt: number;
  openId?: string;
  grantedScopes?: string[];
}

// Shared by clients in this server process. Quotas across replicas are a separate concern.
let nextRequestAt = 0;
let blockedUntil = 0;

async function waitForRequestSlot() {
  const deadline = performance.now() + MAX_RATE_LIMIT_WAIT_MS;
  while (true) {
    const now = performance.now();
    const delay = Math.max(nextRequestAt, blockedUntil) - now;
    if (delay <= 0) {
      nextRequestAt = now + REQUEST_INTERVAL_MS;
      return;
    }
    if (now + delay > deadline) {
      throw new TikTokShopError("rate_limited", {
        retryAfterMs: Math.ceil(delay),
      });
    }
    await sleep(Math.ceil(delay));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOpaqueString(value: unknown): value is string {
  return typeof value === "string" && /^[\x21-\x7E]+$/.test(value);
}

function requireOpaqueString(value: unknown): asserts value is string {
  if (!isOpaqueString(value)) throw new TikTokShopError("invalid_request");
}

function requestIdFrom(value: unknown): string | undefined {
  // Keep only the trace identifier format used by the API, never free-form text.
  return typeof value === "string" && /^\d{14}[A-Fa-f0-9]{12,26}$/.test(value)
    ? value
    : undefined;
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const delay = /^\d+$/.test(value)
    ? Number(value) * 1_000
    : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

function responseError(response: Response, payload: Record<string, unknown>) {
  const status = response.status;
  const code =
    typeof payload.code === "number" && Number.isSafeInteger(payload.code)
      ? payload.code
      : undefined;
  const requestId = requestIdFrom(payload.request_id);
  const details = { status, code, requestId };
  if (status === 429 || code === 36009002) {
    const delay = Math.max(
      1_000,
      retryAfterMs(response.headers.get("retry-after")) ?? 0,
    );
    blockedUntil = Math.max(blockedUntil, performance.now() + delay);
    return new TikTokShopError("rate_limited", {
      ...details,
      retryAfterMs: delay,
    });
  }
  if (status === 401 || status === 403 || code === 105002 || code === 105005) {
    return new TikTokShopError("authentication", details);
  }
  if (status === 408 || (response.ok && code === 36009007)) {
    return new TikTokShopError("timeout", details);
  }
  if (RETRYABLE_HTTP_STATUS.has(status) || (response.ok && code === 36009003)) {
    return new TikTokShopError("unavailable", {
      ...details,
      retryAfterMs: retryAfterMs(response.headers.get("retry-after")),
    });
  }
  return new TikTokShopError("rejected", details);
}

async function send(
  fetcher: typeof fetch,
  createRequest: () => { url: URL; init: RequestInit },
): Promise<ApiResult<unknown>> {
  await waitForRequestSlot();
  const { url, init } = createRequest();
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let response: Response;
  let payload: unknown;

  try {
    response = await fetcher(url, {
      ...init,
      signal,
      redirect: "manual",
      cache: "no-store",
      credentials: "omit",
    });
    payload = await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    });
  } catch {
    throw new TikTokShopError(signal.aborted ? "timeout" : "network");
  }

  const envelope = isRecord(payload) ? payload : {};
  if (
    !response.ok ||
    (typeof envelope.code === "number" && envelope.code !== 0)
  ) {
    throw responseError(response, envelope);
  }
  const requestId = requestIdFrom(envelope.request_id);
  if (envelope.code !== 0 || !("data" in envelope)) {
    throw new TikTokShopError("invalid_response", {
      status: response.status,
      requestId,
    });
  }
  return { data: envelope.data, requestId };
}

async function sendWithRetry(
  fetcher: typeof fetch,
  createRequest: () => { url: URL; init: RequestInit },
  isReadOnly: boolean,
): Promise<ApiResult<unknown>> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send(fetcher, createRequest);
    } catch (error) {
      if (
        !isReadOnly ||
        attempt >= MAX_READ_ATTEMPTS ||
        !(error instanceof TikTokShopError) ||
        !["rate_limited", "timeout", "network", "unavailable"].includes(
          error.kind,
        )
      ) {
        throw error;
      }
      const backoff =
        250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 125);
      const delay = Math.max(backoff, error.details.retryAfterMs ?? 0);
      if (delay > MAX_RETRY_WAIT_MS) throw error;
      await sleep(delay);
    }
  }
}

function buildPath(template: string, params: RequestOptions["params"]): string {
  return template.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
    const value = params?.[name];
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) {
      throw new TikTokShopError("invalid_request");
    }
    return value;
  });
}

function buildQuery(query: Query = {}) {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (
      RESERVED_QUERY_KEYS.has(key.toLowerCase()) ||
      !/^[a-z][a-z0-9_]*$/.test(key) ||
      (typeof value === "number" && !Number.isFinite(value)) ||
      !["string", "number", "boolean"].includes(typeof value)
    ) {
      throw new TikTokShopError("invalid_request");
    }
    result.set(key, String(value));
  }
  return result;
}

function sign(url: URL, secret: string, json?: string): string {
  const query = new URLSearchParams(url.search);
  query.delete("sign");
  query.delete("access_token");
  query.sort();
  const parameters = Array.from(query, ([key, value]) => key + value).join("");
  return createHmac("sha256", secret)
    .update(secret + url.pathname + parameters + (json ?? "") + secret, "utf8")
    .digest("hex");
}

function serializeJson(body: JsonBody | undefined): string | undefined {
  if (body === undefined) return undefined;
  if (isRecord(body)) {
    try {
      const json = JSON.stringify(body);
      if (json?.startsWith("{")) return json;
    } catch {
      // JSON serialization errors may include input values.
    }
  }
  throw new TikTokShopError("invalid_request");
}

function isUnixSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseSellerTokens(
  result: ApiResult<unknown>,
): ApiResult<SellerTokens> {
  const data = isRecord(result.data) ? result.data : {};
  const {
    access_token: accessToken,
    refresh_token: refreshToken,
    access_token_expire_in: accessTokenExpiresAt,
    refresh_token_expire_in: refreshTokenExpiresAt,
    open_id: openId,
    granted_scopes: grantedScopes,
  } = data;
  if (
    data.user_type !== 0 ||
    !isOpaqueString(accessToken) ||
    !isOpaqueString(refreshToken) ||
    !isUnixSeconds(accessTokenExpiresAt) ||
    !isUnixSeconds(refreshTokenExpiresAt) ||
    (openId !== undefined && !isOpaqueString(openId)) ||
    (grantedScopes !== undefined &&
      (!Array.isArray(grantedScopes) || !grantedScopes.every(isOpaqueString)))
  ) {
    throw new TikTokShopError("invalid_response", {
      requestId: result.requestId,
    });
  }
  return {
    data: {
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
      openId,
      grantedScopes,
    },
    requestId: result.requestId,
  };
}

export function createTikTokShopClient(fetcher: typeof fetch = sendHttps) {
  if (getOptionalServerEnvironmentVariable("TIKTOK_SHOP_ENABLED") !== "true") {
    throw new TikTokShopError("disabled");
  }
  const appKey = getRequiredServerEnvironmentVariable("TIKTOK_SHOP_APP_KEY");
  const appSecret = getRequiredServerEnvironmentVariable(
    "TIKTOK_SHOP_APP_SECRET",
  );
  requireOpaqueString(appKey);
  requireOpaqueString(appSecret);

  async function request<Data = unknown>(
    operation: TikTokShopOperation,
    options: RequestOptions,
  ): Promise<ApiResult<Data>> {
    if (!Object.hasOwn(operations, operation))
      throw new TikTokShopError("invalid_request");
    const [method, template, kind] = operations[operation];
    requireOpaqueString(options.accessToken);
    const path = buildPath(template, options.params);
    const query = buildQuery(options.query);
    if (operation === "getAuthorizedShops" && query.has("shop_cipher")) {
      throw new TikTokShopError("invalid_request");
    }
    if (method === "GET" && options.body !== undefined) {
      throw new TikTokShopError("invalid_request");
    }
    const body = options.body;
    const isMultipart = body instanceof FormData;
    if (isMultipart && kind === "read")
      throw new TikTokShopError("invalid_request");
    const json = isMultipart ? undefined : serializeJson(body);
    const headers = new Headers({
      accept: "application/json",
      "x-tts-access-token": options.accessToken,
    });
    if (!isMultipart) headers.set("content-type", "application/json");

    const result = await sendWithRetry(
      fetcher,
      () => {
        const url = new URL(path, API_ORIGIN);
        url.search = query.toString();
        url.searchParams.set("app_key", appKey);
        url.searchParams.set(
          "timestamp",
          String(Math.floor(Date.now() / 1_000)),
        );
        url.searchParams.set("sign", sign(url, appSecret, json));
        return {
          url,
          init: { method, headers, body: isMultipart ? body : json },
        };
      },
      kind === "read",
    );
    // The transport checks the envelope. Domain readers validate the endpoint's data.
    return { data: result.data as Data, requestId: result.requestId };
  }

  async function* paginate<Data = unknown>(
    operation: TikTokShopReadOperation,
    { maxPages = 100, query, ...options }: PaginationOptions,
  ): AsyncGenerator<ApiResult<Data>> {
    if (
      !Number.isSafeInteger(maxPages) ||
      maxPages < 1 ||
      maxPages > 1_000 ||
      !Number.isSafeInteger(query.page_size) ||
      query.page_size < 1 ||
      (operation === "searchOrders" && query.page_size > 100) ||
      operations[operation]?.[2] !== "read"
    ) {
      throw new TikTokShopError("invalid_request");
    }
    let cursor = query.page_token;
    const seen = new Set(cursor ? [cursor] : []);
    for (let page = 0; page < maxPages; page++) {
      const result = await request(operation, {
        ...options,
        query: { ...query, page_token: cursor || undefined },
      });
      const next = isRecord(result.data)
        ? result.data.next_page_token
        : undefined;
      if (
        !isRecord(result.data) ||
        (next != null && typeof next !== "string")
      ) {
        throw new TikTokShopError("invalid_response", {
          requestId: result.requestId,
        });
      }
      if (next && seen.has(next)) {
        throw new TikTokShopError("pagination", {
          requestId: result.requestId,
        });
      }
      yield { data: result.data as Data, requestId: result.requestId };
      if (!next) return;
      cursor = next;
      seen.add(next);
    }
    throw new TikTokShopError("pagination");
  }

  async function getTokens(
    path: "/api/v2/token/get" | "/api/v2/token/refresh",
    parameters: Record<string, string>,
  ) {
    const url = new URL(path, AUTH_ORIGIN);
    url.search = new URLSearchParams({
      app_key: appKey,
      app_secret: appSecret,
      ...parameters,
    }).toString();
    const result = await send(fetcher, () => ({
      url,
      init: {
        method: "GET",
        headers: { accept: "application/json" },
      },
    }));
    return parseSellerTokens(result);
  }

  return {
    authorizationUrl(state: string) {
      requireOpaqueString(state);
      const serviceId = getRequiredServerEnvironmentVariable(
        "TIKTOK_SHOP_SERVICE_ID",
      );
      requireOpaqueString(serviceId);
      const url = new URL(SELLER_AUTHORIZATION_URL);
      url.search = new URLSearchParams({
        service_id: serviceId,
        state,
      }).toString();
      return url;
    },
    // The callback must consume its single-use state before exchanging the code.
    async exchangeCode(code: string) {
      requireOpaqueString(code);
      return getTokens("/api/v2/token/get", {
        auth_code: code,
        grant_type: "authorized_code",
      });
    },
    async refreshTokens(refreshToken: string) {
      requireOpaqueString(refreshToken);
      return getTokens("/api/v2/token/refresh", {
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      });
    },
    request,
    paginate,
  };
}
