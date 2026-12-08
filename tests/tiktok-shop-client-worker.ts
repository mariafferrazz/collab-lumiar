import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { IncomingMessage } from "node:http";
import https, { type RequestOptions } from "node:https";
import { Socket } from "node:net";
import { PassThrough } from "node:stream";
import test from "node:test";

import {
  createTikTokShopClient,
  TikTokShopError,
} from "@/lib/server/tiktok-shop/client";

const accessToken = "test-seller-access-token";
const requestId = "202203070749000101890810281E8C70B7";

function success(data: unknown) {
  return Response.json({ code: 0, data, request_id: requestId });
}

function mockApi(...responses: Array<Response | Error>) {
  const requests: Array<{ url: URL; init?: RequestInit; startedAt: number }> =
    [];
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({
      url: new URL(String(input)),
      init,
      startedAt: performance.now(),
    });
    const response = responses.shift();
    if (!response) throw new Error("Requisição inesperada");
    if (response instanceof Error) throw response;
    return response;
  };
  return { client: createTikTokShopClient(fetcher), requests, fetcher };
}

test.beforeEach(() => {
  process.env.TIKTOK_SHOP_ENABLED = "true";
  process.env.TIKTOK_SHOP_APP_KEY = "test-app-key";
  process.env.TIKTOK_SHOP_APP_SECRET = "test-app-secret";
  process.env.TIKTOK_SHOP_SERVICE_ID = "test-service-id";
});

test("a flag desligada bloqueia a criação mesmo com credenciais ausentes", () => {
  delete process.env.TIKTOK_SHOP_ENABLED;
  delete process.env.TIKTOK_SHOP_APP_SECRET;
  assert.throws(() => createTikTokShopClient(), { kind: "disabled" });
  process.env.TIKTOK_SHOP_ENABLED = "false";
  assert.throws(() => createTikTokShopClient(), { kind: "disabled" });
});

test("usa os contratos de autorização ROW, emissão, renovação e descoberta", async () => {
  const data = {
    user_type: 0,
    access_token: accessToken,
    refresh_token: "test-refresh-token",
    access_token_expire_in: 1_800_000_000,
    refresh_token_expire_in: 1_801_000_000,
    open_id: "test-seller",
    granted_scopes: ["seller.authorization.info"],
  };
  const { client, requests } = mockApi(
    success(data),
    success({ ...data, refresh_token: "test-rotated-refresh-token" }),
    success({ shops: [{ id: "123", cipher: "test-cipher" }] }),
  );

  const link = client.authorizationUrl("test-state");
  assert.equal(
    link.origin + link.pathname,
    "https://services.tiktokshop.com/open/authorize",
  );
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    service_id: "test-service-id",
    state: "test-state",
  });
  assert.throws(() => client.authorizationUrl(" "), {
    kind: "invalid_request",
  });
  const issued = await client.exchangeCode("test-code");
  assert.deepEqual(issued.data, {
    accessToken,
    refreshToken: "test-refresh-token",
    accessTokenExpiresAt: 1_800_000_000,
    refreshTokenExpiresAt: 1_801_000_000,
    openId: "test-seller",
    grantedScopes: ["seller.authorization.info"],
  });
  const renewed = await client.refreshTokens(issued.data.refreshToken);
  assert.equal(renewed.data.refreshToken, "test-rotated-refresh-token");
  await client.request("getAuthorizedShops", { accessToken });
  const [exchange, refresh, shops] = requests;
  assert.equal(
    exchange.url.origin + exchange.url.pathname,
    "https://auth.tiktok-shops.com/api/v2/token/get",
  );
  assert.equal(exchange.init?.method, "GET");
  assert.deepEqual(Object.fromEntries(exchange.url.searchParams), {
    app_key: "test-app-key",
    app_secret: "test-app-secret",
    auth_code: "test-code",
    grant_type: "authorized_code",
  });
  assert.equal(refresh.url.pathname, "/api/v2/token/refresh");
  assert.equal(
    refresh.url.searchParams.get("refresh_token"),
    "test-refresh-token",
  );
  assert.equal(refresh.url.searchParams.get("grant_type"), "refresh_token");
  assert.equal(shops.url.pathname, "/authorization/202309/shops");
  assert.equal(shops.url.searchParams.has("shop_cipher"), false);
  assert.equal(
    new Headers(shops.init?.headers).get("content-type"),
    "application/json",
  );
});

test("assina query decodificada e corpo exato e deixa o token somente no header", async (t) => {
  t.mock.method(Date, "now", () => 1_710_000_000_123);
  const { client, requests } = mockApi(success({ orders: [] }));
  const body = { order_status: "UNPAID" };
  await client.request("searchOrders", {
    accessToken,
    query: { shop_cipher: "test-cipher", page_token: "next+/%=", page_size: 2 },
    body,
  });
  const [{ url, init }] = requests;
  assert.equal(url.origin, "https://open-api.tiktokglobalshop.com");
  assert.equal(url.pathname, "/order/202309/orders/search");
  assert.equal(url.searchParams.get("timestamp"), "1710000000");
  assert.equal(url.searchParams.get("page_token"), "next+/%=");
  assert.equal(url.searchParams.has("access_token"), false);
  assert.equal(url.searchParams.has("app_secret"), false);
  assert.equal(init?.method, "POST");
  assert.equal(init?.body, '{"order_status":"UNPAID"}');
  assert.equal(init?.redirect, "manual");
  assert.equal(init?.cache, "no-store");
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("x-tts-access-token"), accessToken);
  assert.equal(headers.get("content-type"), "application/json");
  const expected = createHmac("sha256", "test-app-secret")
    .update(
      'test-app-secret/order/202309/orders/searchapp_keytest-app-keypage_size2page_tokennext+/%=shop_ciphertest-ciphertimestamp1710000000{"order_status":"UNPAID"}test-app-secret',
    )
    .digest("hex");
  assert.equal(url.searchParams.get("sign"), expected);
});

test("exclui multipart da assinatura e usa corpo JSON no DELETE documentado", async (t) => {
  t.mock.method(Date, "now", () => 1_710_000_000_000);
  const { client, requests } = mockApi(
    success({ uri: "test-uri" }),
    success({}),
  );
  const form = new FormData();
  form.set("data", new Blob(["imagem"], { type: "image/jpeg" }), "foto.jpg");
  await client.request("uploadProductImage", { accessToken, body: form });
  await client.request("deleteShopWebhook", {
    accessToken,
    query: { shop_cipher: "test-cipher" },
    body: { event_type: "ORDER_STATUS_CHANGE" },
  });
  const [upload, webhook] = requests;
  assert.equal(upload.init?.body, form);
  assert.equal(new Headers(upload.init?.headers).has("content-type"), false);
  assert.equal(
    upload.url.searchParams.get("sign"),
    "41e9e762d88aede840d9497be9019b56f5d1d2e000eaf43e5ac5ab5a448e0af9",
  );
  assert.equal(webhook.init?.method, "DELETE");
  assert.equal(webhook.url.pathname, "/event/202309/webhooks");
  assert.equal(webhook.init?.body, '{"event_type":"ORDER_STATUS_CHANGE"}');
});

test("pagina com cursores opacos e detecta ciclos e limite de páginas", async () => {
  const { client, requests } = mockApi(
    success({ orders: ["A"], next_page_token: "next+/%=" }),
    success({ orders: ["B"], next_page_token: "" }),
    success({ orders: [], next_page_token: "saved" }),
    success({ orders: [], next_page_token: "next" }),
  );
  const options = {
    accessToken,
    query: { page_size: 2, shop_cipher: "test-cipher" },
    body: {},
  };
  const orders: string[] = [];
  for await (const page of client.paginate<{ orders: string[] }>(
    "searchOrders",
    options,
  )) {
    orders.push(...page.data.orders);
  }
  assert.deepEqual(orders, ["A", "B"]);
  assert.equal(requests[0].url.searchParams.has("page_token"), false);
  assert.equal(requests[1].url.searchParams.get("page_token"), "next+/%=");
  const cycle = client.paginate("searchOrders", {
    ...options,
    query: { ...options.query, page_token: "saved" },
  });
  await assert.rejects(cycle.next(), { kind: "pagination" });
  const capped = client.paginate("searchOrders", { ...options, maxPages: 1 });
  assert.equal((await capped.next()).done, false);
  await assert.rejects(capped.next(), { kind: "pagination" });
  assert.equal(requests.length, 4);
});

test("limita a frequência e honra Retry-After e o código de rate limit em leituras", async () => {
  const { client, requests, fetcher } = mockApi(
    new Response("temporariamente indisponível", {
      status: 429,
      headers: { "Retry-After": "1" },
    }),
    Response.json({ code: 36009002, request_id: requestId }),
    success({ orders: [] }),
    success({ shops: [] }),
  );
  const secondClient = createTikTokShopClient(fetcher);
  await client.request("searchOrders", {
    accessToken,
    query: { page_size: 1 },
    body: {},
  });
  await secondClient.request("getAuthorizedShops", { accessToken });
  assert.equal(requests.length, 4);
  assert.equal(requests[0].init?.method, "POST");
  assert.equal(requests[1].init?.method, "POST");
  assert.equal(requests[2].init?.method, "POST");
  assert.ok(requests[1].startedAt - requests[0].startedAt >= 980);
  assert.ok(requests[2].startedAt - requests[1].startedAt >= 980);
  assert.ok(requests[3].startedAt - requests[2].startedAt >= 190);
});

test("repete falhas transitórias de leitura até três tentativas e saneia os erros", async () => {
  const { client, requests } = mockApi(
    new Error("URL com access_token=test-seller-access-token"),
    new Response("503", { status: 503 }),
    Response.json({
      code: 36009003,
      message: "segredo de teste",
      request_id: requestId,
    }),
  );
  await assert.rejects(
    client.request("getAuthorizedShops", { accessToken }),
    (error: unknown) => {
      assert.ok(error instanceof TikTokShopError);
      assert.equal(error.kind, "unavailable");
      assert.deepEqual(error.details, {
        status: 200,
        code: 36009003,
        requestId,
        retryAfterMs: undefined,
      });
      assert.doesNotMatch(String(error), /segredo|access_token/);
      assert.equal(error.cause, undefined);
      return true;
    },
  );
  assert.equal(requests.length, 3);
});

test("tentativas de escrita e de emissão ou renovação de token não são repetidas", async () => {
  const { client, requests } = mockApi(
    new Response("falha", { status: 503 }),
    new Error("erro contendo URL com app_secret"),
    new Response(null, {
      status: 302,
      headers: { Location: "https://example.invalid" },
    }),
  );
  await assert.rejects(
    client.request("createProduct", { accessToken, body: { title: "Peça" } }),
    { kind: "unavailable" },
  );
  await assert.rejects(client.refreshTokens("test-refresh-token"), {
    kind: "network",
  });
  await assert.rejects(client.exchangeCode("test-code"), { kind: "rejected" });
  assert.deepEqual(
    requests.map(({ url }) => url.pathname),
    ["/product/202309/products", "/api/v2/token/refresh", "/api/v2/token/get"],
  );
  assert.equal(requests[2].init?.redirect, "manual");
});

test("rejeita parâmetros reservados, payload inválido e credenciais expiradas", async () => {
  const { client, requests } = mockApi(
    new Response("HTML"),
    Response.json({
      code: 105002,
      message: accessToken,
      request_id: accessToken,
    }),
    success({ user_type: 1 }),
  );
  await assert.rejects(
    client.request("getAuthorizedShops", {
      accessToken,
      query: { access_token: accessToken },
    }),
    { kind: "invalid_request" },
  );
  await assert.rejects(
    client.request("getProduct", {
      accessToken,
      params: { product_id: "../" },
    }),
    { kind: "invalid_request" },
  );
  await assert.rejects(client.request("getAuthorizedShops", { accessToken }), {
    kind: "invalid_response",
  });
  await assert.rejects(client.request("getAuthorizedShops", { accessToken }), {
    kind: "authentication",
    details: { status: 200, code: 105002, requestId: undefined },
  });
  await assert.rejects(client.exchangeCode("test-code"), {
    kind: "invalid_response",
  });
  assert.equal(requests.length, 3);
});

test("o timeout abrange a leitura do corpo e não repete uma escrita", async (t) => {
  const timeout = t.mock.method(AbortSignal, "timeout", () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    return controller.signal;
  });
  const client = createTikTokShopClient(async (_url, init) => {
    return new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener(
            "abort",
            () => controller.error(init.signal?.reason),
            { once: true },
          );
        },
      }),
    );
  });
  await assert.rejects(
    client.request("createProduct", { accessToken, body: {} }),
    { kind: "timeout" },
  );
  assert.equal(timeout.mock.callCount(), 1);
  assert.deepEqual(timeout.mock.calls[0].arguments, [10_000]);
});

test("usa o transporte HTTPS nativo sem entregar a query de autenticação ao fetch global", async (t) => {
  const nextFetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("fetch global não deve receber dados privados");
  });
  const outgoingBodies: string[] = [];
  const request = t.mock.method(
    https,
    "request",
    (
      _url: string,
      _options: RequestOptions,
      respond: (response: IncomingMessage) => void,
    ) => {
      const outgoing = new PassThrough();
      outgoing.on("data", (chunk: Buffer) =>
        outgoingBodies.push(chunk.toString("utf8")),
      );
      outgoing.once("finish", () => {
        const incoming = new IncomingMessage(new Socket());
        incoming.statusCode = 200;
        incoming.rawHeaders = ["content-type", "application/json"];
        respond(incoming);
        incoming.push(
          JSON.stringify({
            code: 0,
            data: {
              user_type: 0,
              access_token: accessToken,
              refresh_token: "test-refresh-token",
              access_token_expire_in: 1_800_000_000,
              refresh_token_expire_in: 1_801_000_000,
            },
          }),
        );
        incoming.push(null);
      });
      return outgoing;
    },
  );
  const client = createTikTokShopClient();
  await client.exchangeCode("test-code");
  await client.request("createProduct", {
    accessToken,
    body: { title: "Peça" },
  });
  assert.equal(nextFetch.mock.callCount(), 0);
  assert.equal(request.mock.callCount(), 2);
  const [authUrl, authOptions] = request.mock.calls[0].arguments;
  assert.equal(new URL(authUrl).origin, "https://auth.tiktok-shops.com");
  assert.equal(authOptions.method, "GET");
  assert.ok(authOptions.signal);
  const content = '{"title":"Peça"}';
  assert.deepEqual(outgoingBodies, [content]);
  const [, apiOptions] = request.mock.calls[1].arguments;
  assert.equal(
    new Headers(apiOptions.headers as HeadersInit).get("content-length"),
    String(Buffer.byteLength(content)),
  );
});

test("repassa Retry-After longo e bloqueia novas chamadas durante o cooldown", async () => {
  const { client, requests } = mockApi(
    new Response(null, { status: 429, headers: { "Retry-After": "20" } }),
  );
  await assert.rejects(client.request("getAuthorizedShops", { accessToken }), {
    kind: "rate_limited",
    details: {
      status: 429,
      code: undefined,
      requestId: undefined,
      retryAfterMs: 20_000,
    },
  });
  await assert.rejects(client.request("getAuthorizedShops", { accessToken }), {
    kind: "rate_limited",
  });
  assert.equal(requests.length, 1);
});
