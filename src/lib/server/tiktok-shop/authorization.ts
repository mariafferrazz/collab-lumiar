import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { TikTokShopTarget } from "./authorization-settings";
import type {
  SavedAuthorization,
  TikTokShopAuthorizationStore,
} from "./authorization-store";
import { type createTikTokShopClient, TikTokShopError } from "./client";
import {
  openTikTokShopCredentials,
  sealTikTokShopCredentials,
  type TikTokShopCredentials,
} from "./credentials";

type Provider = ReturnType<typeof createTikTokShopClient>;
type Tokens = Awaited<ReturnType<Provider["exchangeCode"]>>["data"];
type AuthorizationState =
  | "active"
  | "busy"
  | "disconnected"
  | "reconnect"
  | "revoked";

function stateHash(state: string) {
  return createHash("sha256").update(state).digest("hex");
}

function validTokens(tokens: Tokens, previousOpenId?: string) {
  const scopes = tokens.grantedScopes;
  return (
    (!previousOpenId || !tokens.openId || tokens.openId === previousOpenId) &&
    (!scopes || scopes.includes("seller.authorization.info")) &&
    [tokens.accessTokenExpiresAt, tokens.refreshTokenExpiresAt].every(
      (seconds) => {
        const expires = new Date(seconds * 1_000).getTime();
        return Number.isFinite(expires) && expires > Date.now();
      },
    )
  );
}

function tokenMaterial(
  tokens: Tokens,
  shopCipher: string,
  previousOpenId?: string,
): TikTokShopCredentials {
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    shopCipher,
    openId: tokens.openId ?? previousOpenId,
  };
}

function saveTokens(
  key: Buffer,
  id: string,
  tokens: Tokens,
  shopName: string,
  material: TikTokShopCredentials,
): SavedAuthorization {
  return {
    shopName,
    accessExpiresAt: new Date(tokens.accessTokenExpiresAt * 1_000),
    refreshExpiresAt: new Date(tokens.refreshTokenExpiresAt * 1_000),
    sealedCredentials: sealTikTokShopCredentials(key, id, material),
  };
}

export function createTikTokShopAuthorization(
  store: TikTokShopAuthorizationStore,
  provider: Provider,
  { target, key }: { target: TikTokShopTarget; key: Buffer },
) {
  async function findShop(accessToken: string) {
    const { data } = await provider.request<{ shops?: unknown }>(
      "getAuthorizedShops",
      { accessToken },
    );
    if (!data || !Array.isArray(data.shops))
      throw new TikTokShopError("invalid_response");
    const matches = data.shops.filter(
      (shop: unknown): shop is Record<string, unknown> =>
        typeof shop === "object" &&
        shop !== null &&
        "id" in shop &&
        shop.id === target.externalShopId,
    );
    if (matches.length === 0) return undefined;
    const [shop] = matches;
    if (
      matches.length !== 1 ||
      typeof shop.region !== "string" ||
      typeof shop.seller_type !== "string" ||
      typeof shop.name !== "string" ||
      !shop.name.trim() ||
      typeof shop.cipher !== "string" ||
      !/^[\x21-\x7e]+$/.test(shop.cipher)
    ) {
      throw new TikTokShopError("invalid_response");
    }
    if (shop.region !== "BR" || shop.seller_type !== "LOCAL") return undefined;
    return {
      name: [...shop.name.trim()].slice(0, 160).join(""),
      cipher: shop.cipher,
    };
  }

  return {
    async start(sessionId: string) {
      const state = randomBytes(32).toString("base64url");
      const redirect = provider.authorizationUrl(state);
      await store.saveState(target, sessionId, stateHash(state));
      return redirect;
    },

    async callback(sessionId: string, query: URLSearchParams) {
      const states = query.getAll("state");
      const [state] = states;
      if (
        states.length !== 1 ||
        !/^[A-Za-z0-9_-]{43}$/.test(state) ||
        !(await store.consumeState(target, sessionId, stateHash(state)))
      ) {
        return "invalid_state";
      }
      const codes = query.getAll("code");
      const [code] = codes;
      if (query.has("error") || codes.length !== 1 || !code) return "denied";
      if (!/^[\x21-\x7e]{1,2048}$/.test(code)) return "denied";

      const claim = await store.claim(target, "authorize");
      if (claim.outcome !== "claimed") return claim.outcome;
      try {
        const { data: tokens } = await provider.exchangeCode(code);
        if (!validTokens(tokens)) {
          await store.settle(claim);
          return "denied";
        }
        const shop = await findShop(tokens.accessToken);
        if (!shop) {
          await store.settle(claim);
          return "shop_not_found";
        }
        const material = tokenMaterial(tokens, shop.cipher);
        const saved = saveTokens(
          key,
          claim.connectionId,
          tokens,
          shop.name,
          material,
        );
        return (await store.settle(claim, {
          status: "active",
          saved,
          verified: true,
        }))
          ? "connected"
          : "busy";
      } catch {
        await store.settle(claim);
        return "unavailable";
      }
    },

    async status() {
      const row = await store.readStatus(target);
      const now = Date.now();
      const pending = row?.operationUntil && row.operationUntil.getTime() > now;
      const expiredWrite =
        row?.operationKind === "refresh" || row?.operationKind === "authorize";
      const state: AuthorizationState = pending
        ? "busy"
        : row?.status === "revoked"
          ? "revoked"
          : expiredWrite ||
              (row?.refreshExpiresAt && row.refreshExpiresAt.getTime() <= now)
            ? "reconnect"
            : row?.status === "active" && row.shopName
              ? "active"
              : row?.shopName
                ? "reconnect"
                : "disconnected";
      return {
        state,
        ...target,
        shopName: row?.shopName,
        accessExpiresAt: row?.accessExpiresAt,
        refreshExpiresAt: row?.refreshExpiresAt,
        checkedAt: row?.checkedAt,
      };
    },

    async check() {
      const claim = await store.claim(target, "check");
      if (claim.outcome !== "claimed") return claim.outcome;
      const saved = claim.saved;
      if (!saved) {
        await store.settle(claim, { status: "disabled" });
        return "reconnect";
      }

      let attemptedRefresh = false;
      let rotated: SavedAuthorization | undefined;
      try {
        let material = openTikTokShopCredentials(
          key,
          claim.connectionId,
          saved.sealedCredentials,
        );
        let shouldRefresh = claim.operation === "refresh";
        let shop: Awaited<ReturnType<typeof findShop>>;

        if (!shouldRefresh) {
          try {
            shop = await findShop(material.accessToken);
          } catch (error) {
            if (
              !(error instanceof TikTokShopError) ||
              error.details.code !== 105002
            )
              throw error;
            if (!(await store.promoteRefresh(claim))) return "busy";
            shouldRefresh = true;
          }
        }
        if (shouldRefresh) {
          attemptedRefresh = true;
          const { data: tokens } = await provider.refreshTokens(
            material.refreshToken,
          );
          if (!validTokens(tokens, material.openId)) {
            await store.settle(claim, { status: "disabled" });
            return "reconnect";
          }
          material = tokenMaterial(
            tokens,
            material.shopCipher,
            material.openId,
          );
          rotated = saveTokens(
            key,
            claim.connectionId,
            tokens,
            saved.shopName,
            material,
          );
          shop = await findShop(material.accessToken);
        }

        if (!shop) {
          await store.settle(claim, { status: "revoked" });
          return "reconnect";
        }

        return (await store.settle(claim, {
          status: "active",
          saved: {
            ...(rotated ?? saved),
            shopName: shop.name,
            sealedCredentials: sealTikTokShopCredentials(
              key,
              claim.connectionId,
              {
                ...material,
                shopCipher: shop.cipher,
              },
            ),
          },
          verified: true,
        }))
          ? "checked"
          : "busy";
      } catch (error) {
        const rejected =
          error instanceof TikTokShopError && error.kind === "authentication";
        const rateLimited =
          error instanceof TikTokShopError && error.kind === "rate_limited";
        // An uncertain refresh may have rotated the token. Require fresh consent
        // rather than submitting the same token after a timeout or process failure.
        if (rejected || (attemptedRefresh && !rotated && !rateLimited)) {
          await store.settle(claim, { status: "disabled" });
          return "reconnect";
        }
        await store.settle(claim, { saved: rotated });
        return "unavailable";
      }
    },
  };
}
