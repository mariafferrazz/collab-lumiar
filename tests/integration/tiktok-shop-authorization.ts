import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";

import * as schema from "@/db/schema";
import { createTikTokShopAuthorization } from "@/lib/server/tiktok-shop/authorization";
import { createTikTokShopAuthorizationStore } from "@/lib/server/tiktok-shop/authorization-store";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import { openTikTokShopCredentials } from "@/lib/server/tiktok-shop/credentials";

const target = { environment: "sandbox", externalShopId: "77712345" } as const;
const mockKey = Buffer.alloc(32, 11);
const mockShop = {
  id: target.externalShopId,
  name: "[MOCK] COLLAB Brasil",
  region: "BR",
  seller_type: "LOCAL",
  cipher: "MOCK_SHOP_CIPHER",
};
const mockEnv = {
  TIKTOK_SHOP_ENABLED: "true",
  TIKTOK_SHOP_APP_KEY: "MOCK_APP_KEY",
  TIKTOK_SHOP_APP_SECRET: "MOCK_APP_SECRET",
  TIKTOK_SHOP_SERVICE_ID: "MOCK_SERVICE",
};

function mockTokens(label: string) {
  const now = Math.floor(Date.now() / 1_000);
  return {
    user_type: 0,
    access_token: `MOCK_ACCESS_${label}`,
    refresh_token: `MOCK_REFRESH_${label}`,
    access_token_expire_in: now + 3_600,
    refresh_token_expire_in: now + 7_200,
    open_id: "MOCK_SELLER",
    granted_scopes: ["seller.authorization.info"],
  };
}

const success = (data: unknown) => Response.json({ code: 0, data });

export async function checkTikTokShopAuthorizationWithMock(sql: Sql) {
  const previousEnv = new Map(
    Object.keys(mockEnv).map((name) => [name, process.env[name]]),
  );
  Object.assign(process.env, mockEnv);
  try {
    const userId = randomUUID();
    const sessionId = randomUUID();
    const otherSessionId = randomUUID();
    await sql`
      INSERT INTO "user" (id, name, email, role)
      VALUES (${userId}, 'Admin TikTok Mock', 'tiktok-auth@example.invalid', 'ADMIN')
    `;
    await sql`
      INSERT INTO "session" (id, user_id, token, expires_at, updated_at)
      VALUES (${sessionId}, ${userId}, 'MOCK_ADMIN_SESSION', now() + interval '1 hour', now()),
             (${otherSessionId}, ${userId}, 'MOCK_OTHER_SESSION', now() + interval '1 hour', now())
    `;

    const refreshStarted = Promise.withResolvers<void>();
    const releaseRefresh = Promise.withResolvers<void>();
    const issuedCodes: string[] = [];
    const usedRefreshTokens: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path === "/api/v2/token/get") {
        assert.equal(url.origin, "https://auth.tiktok-shops.com");
        const code = url.searchParams.get("auth_code");
        assert.ok(code);
        issuedCodes.push(code);
        return success(mockTokens(code));
      }
      if (path === "/api/v2/token/refresh") {
        const refreshToken = url.searchParams.get("refresh_token");
        assert.ok(refreshToken);
        usedRefreshTokens.push(refreshToken);
        refreshStarted.resolve();
        await releaseRefresh.promise;
        return success(mockTokens("ROTATED"));
      }
      assert.equal(url.origin, "https://open-api.tiktokglobalshop.com");
      assert.equal(path, "/authorization/202309/shops");
      const token = new Headers(init?.headers).get("x-tts-access-token");
      const wrongShop = {
        ...mockShop,
        id: "100001",
        name: "[MOCK] Outra loja",
      };
      return success({
        shops:
          token === "MOCK_ACCESS_WRONG" ? [wrongShop] : [wrongShop, mockShop],
      });
    };

    const makeService = () =>
      createTikTokShopAuthorization(
        createTikTokShopAuthorizationStore(drizzle({ client: sql, schema })),
        createTikTokShopClient(mockFetch),
        { target, key: mockKey },
      );
    const service = makeService();
    const instance = makeService();
    const start = async (code: string) => {
      const link = await service.start(sessionId);
      assert.equal(link.origin, "https://services.tiktokshop.com");
      assert.equal(link.searchParams.get("service_id"), "MOCK_SERVICE");
      const state = link.searchParams.get("state");
      assert.ok(state);
      return new URLSearchParams({ code, state });
    };
    const readStored = async () => {
      const [row] = await sql<
        { connection_id: string; sealed_credentials: string }[]
      >`
        SELECT connection_id, sealed_credentials FROM tiktok_shop_authorizations
      `;
      assert.ok(row);
      return row;
    };

    const initial = await start("INITIAL");
    const [stateRow] = await sql<
      { state_hash: string }[]
    >`SELECT state_hash FROM tiktok_shop_authorization_states`;
    assert.equal(
      stateRow?.state_hash,
      createHash("sha256")
        .update(initial.get("state") ?? "")
        .digest("hex"),
    );
    assert.equal(
      await service.callback(otherSessionId, initial),
      "invalid_state",
    );
    const repeatedState = new URLSearchParams(initial);
    repeatedState.append("state", "duplicate");
    assert.equal(
      await service.callback(sessionId, repeatedState),
      "invalid_state",
    );
    const expired = await start("EXPIRED");
    await sql`
      UPDATE tiktok_shop_authorization_states SET expires_at = now() - interval '1 minute'
      WHERE state_hash = ${createHash("sha256")
        .update(expired.get("state") ?? "")
        .digest("hex")}
    `;
    assert.equal(await service.callback(sessionId, expired), "invalid_state");
    assert.deepEqual(issuedCodes, []);

    const outcomes = await Promise.all([
      service.callback(sessionId, initial),
      instance.callback(sessionId, initial),
    ]);
    assert.deepEqual(outcomes.sort(), ["connected", "invalid_state"]);
    assert.deepEqual(issuedCodes, ["INITIAL"]);
    const info = await service.status();
    assert.equal(info.state, "active");
    assert.equal(info.shopName, mockShop.name);
    assert.doesNotMatch(
      JSON.stringify(info),
      /MOCK_ACCESS|MOCK_REFRESH|MOCK_SHOP_CIPHER|sealedCredentials/,
    );

    const stored = await readStored();
    assert.doesNotMatch(
      stored.sealed_credentials,
      /MOCK_ACCESS|MOCK_REFRESH|MOCK_SHOP_CIPHER/,
    );
    assert.equal(
      openTikTokShopCredentials(
        mockKey,
        stored.connection_id,
        stored.sealed_credentials,
      ).shopCipher,
      mockShop.cipher,
    );
    assert.throws(() =>
      openTikTokShopCredentials(
        mockKey,
        randomUUID(),
        stored.sealed_credentials,
      ),
    );
    assert.throws(() =>
      openTikTokShopCredentials(
        Buffer.alloc(32, 12),
        stored.connection_id,
        stored.sealed_credentials,
      ),
    );

    assert.equal(
      await service.callback(sessionId, await start("WRONG")),
      "shop_not_found",
    );
    assert.deepEqual(await readStored(), stored);
    assert.equal(await service.check(), "checked");
    await sql`UPDATE tiktok_shop_authorizations SET access_expires_at = now() - interval '1 minute'`;
    const refresh = service.check();
    try {
      await Promise.race([
        refreshStarted.promise,
        refresh.then((result) => assert.fail(result)),
      ]);
      assert.equal(await instance.check(), "busy");
      assert.equal(
        await instance.callback(sessionId, await start("BUSY")),
        "busy",
      );
      assert.deepEqual(usedRefreshTokens, ["MOCK_REFRESH_INITIAL"]);
    } finally {
      releaseRefresh.resolve();
      assert.equal(await refresh, "checked");
    }
    const afterRefresh = await readStored();
    assert.notEqual(afterRefresh.sealed_credentials, stored.sealed_credentials);
    assert.equal(
      openTikTokShopCredentials(
        mockKey,
        afterRefresh.connection_id,
        afterRefresh.sealed_credentials,
      ).refreshToken,
      "MOCK_REFRESH_ROTATED",
    );

    await sql`
      UPDATE tiktok_shop_authorizations
      SET operation_id = ${randomUUID()}, operation_kind = 'refresh', operation_until = now() - interval '1 minute'
    `;
    assert.equal((await service.status()).state, "reconnect");
    assert.equal(await service.check(), "reconnect");
    assert.equal(usedRefreshTokens.length, 1);
    assert.equal(
      await service.callback(sessionId, await start("RECONNECTED")),
      "connected",
    );
    const afterReconnect = await readStored();
    assert.equal(afterReconnect.connection_id, stored.connection_id);
    assert.equal(
      openTikTokShopCredentials(
        mockKey,
        afterReconnect.connection_id,
        afterReconnect.sealed_credentials,
      ).refreshToken,
      "MOCK_REFRESH_RECONNECTED",
    );
    assert.deepEqual(issuedCodes, ["INITIAL", "WRONG", "RECONNECTED"]);
  } finally {
    for (const [name, value] of previousEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
