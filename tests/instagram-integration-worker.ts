import assert from "node:assert/strict";
import test from "node:test";

import { getCachedInstagramFeed } from "@/lib/server/instagram";
import {
  exchangeInstagramCode,
  instagramAuthorizationUrl,
  refreshInstagramCredentials,
} from "@/lib/server/instagram-credentials";

const config = {
  appId: "1234",
  appSecret: "test-only-secret",
  redirectUri: "https://example.test/api/instagram/callback",
};

test("Instagram Login solicita apenas escopo de leitura e valida callback HTTPS", () => {
  const url = instagramAuthorizationUrl(config, "state-for-test");
  assert.equal(url.origin, "https://www.instagram.com");
  assert.equal(url.searchParams.get("scope"), "instagram_business_basic");
  assert.equal(url.searchParams.get("state"), "state-for-test");
  assert.equal(url.searchParams.get("redirect_uri"), config.redirectUri);
  assert.ok(!url.href.includes(config.appSecret));
  assert.throws(() =>
    instagramAuthorizationUrl(
      {
        ...config,
        redirectUri: "http://localhost:3113/api/instagram/callback",
      },
      "state",
    ),
  );
});

test("troca o código, confirma o perfil da COLLAB e obtém token longo", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: URL, args: RequestInit) => {
      if (url.origin === "https://api.instagram.com") {
        assert.equal(args.method, "POST");
        assert.equal(
          (args.body as URLSearchParams).get("redirect_uri"),
          config.redirectUri,
        );
        return Response.json({
          data: [
            {
              access_token: "mock-short",
              permissions: "instagram_business_basic",
            },
          ],
        });
      }
      if (url.pathname === "/access_token") {
        assert.equal(url.searchParams.get("grant_type"), "ig_exchange_token");
        return Response.json({
          access_token: "mock-long",
          expires_in: 5184000,
        });
      }
      assert.equal(url.pathname, "/v27.0/me");
      assert.deepEqual(args.headers, { Authorization: "Bearer mock-long" });
      return Response.json({ user_id: "4321", username: "lojacollablumiar" });
    },
  );
  const result = await exchangeInstagramCode(config, "mock-code");
  assert.equal(result.userId, "4321");
  assert.equal(result.accessToken, "mock-long");
  assert.equal(result.expiresAt - result.issuedAt, 5184000000);
  assert.equal(mock.mock.callCount(), 3);
});

test("bloqueia autorização com acesso extra e conta diferente", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [
        {
          access_token: "mock-short",
          permissions:
            "instagram_business_basic,instagram_business_manage_messages",
        },
      ],
    }),
  );
  await assert.rejects(
    exchangeInstagramCode(config, "mock-code"),
    /somente a leitura/u,
  );
  assert.equal(mock.mock.callCount(), 1);
  mock.mock.mockImplementation(async (input: URL | RequestInfo) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === "https://api.instagram.com")
      return Response.json({
        access_token: "mock-short",
        permissions: ["instagram_business_basic"],
      });
    if (url.pathname === "/access_token")
      return Response.json({ access_token: "mock-long", expires_in: 5184000 });
    return Response.json({ user_id: "5", username: "outra-conta" });
  });
  await assert.rejects(
    exchangeInstagramCode(config, "mock-code"),
    /conta autorizada/u,
  );
});

test("renova token válido próximo do vencimento sem tentar token expirado", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.pathname, "/refresh_access_token");
    assert.equal(url.searchParams.get("grant_type"), "ig_refresh_token");
    return Response.json({ access_token: "mock-renewed", expires_in: 5184000 });
  });
  const day = 86_400_000;
  const now = Date.now();
  const credentials = {
    userId: "9",
    accessToken: "mock-old",
    issuedAt: now - 10 * day,
    expiresAt: now + 15 * day,
  };
  assert.equal(
    await refreshInstagramCredentials(credentials, now),
    credentials,
  );
  await assert.rejects(
    refreshInstagramCredentials({ ...credentials, expiresAt: now }, now),
    /expirou/u,
  );
  assert.equal(mock.mock.callCount(), 0);
  const updated = await refreshInstagramCredentials(
    { ...credentials, expiresAt: now + 7 * day },
    now,
  );
  assert.equal(updated.accessToken, "mock-renewed");
  assert.equal(updated.userId, "9");
});

test("o feed guarda até seis publicações, usa cache e não coloca token na URL", async (t) => {
  const data = Array.from({ length: 8 }, (_, index) => ({
    id: String(index),
    media_type: "IMAGE",
    media_url: "https://cdn.example.test/img",
    permalink: "https://www.instagram.com/p/exemplo/",
    timestamp: new Date(Date.UTC(2026, 10, index + 1)).toISOString(),
  }));
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: URL, options: RequestInit) => {
      assert.equal(url.pathname, "/v27.0/8765/media");
      assert.equal(url.searchParams.get("limit"), "6");
      assert.equal(url.searchParams.get("access_token"), null);
      assert.equal(
        (options.headers as Record<string, string>).Authorization,
        "Bearer mock-feed",
      );
      return Response.json({ data });
    },
  );
  const [preview, all] = await Promise.all([
    getCachedInstagramFeed("8765", "mock-feed", 3),
    getCachedInstagramFeed("8765", "mock-feed", 50),
  ]);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(preview.posts.length, 3);
  assert.equal(all.posts.length, 6);
  assert.equal(all.posts[0]?.id, "7");
});

test("o feed usa o estado seguro quando o token foi invalidado", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { code: 190 } }, { status: 400 }),
  );
  assert.deepEqual(await getCachedInstagramFeed("10", "mock-expired"), {
    status: "token-expired",
    posts: [],
  });
});
