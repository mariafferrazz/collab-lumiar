import "server-only";

import {
  getOptionalServerEnvironmentVariable,
  getRequiredServerEnvironmentVariable,
} from "@/lib/server/env";

export const TIKTOK_SHOP_ADMIN_PATH = "/admin/tiktok-shop";
export const TIKTOK_SHOP_CALLBACK_PATH = "/api/tiktok-shop/callback";

export interface TikTokShopTarget {
  environment: "sandbox" | "production";
  externalShopId: string;
}

export function isTikTokShopAuthorizationEnabled(): boolean {
  return getOptionalServerEnvironmentVariable("TIKTOK_SHOP_ENABLED") === "true";
}

export function isTikTokStockSyncEnabled(): boolean {
  return (
    getOptionalServerEnvironmentVariable("TIKTOK_SHOP_STOCK_SYNC_ENABLED") ===
    "true"
  );
}

export function isTikTokOrderImportEnabled(): boolean {
  return (
    getOptionalServerEnvironmentVariable("TIKTOK_SHOP_ORDER_IMPORT_ENABLED") ===
    "true"
  );
}

export function readTikTokShopTarget(): TikTokShopTarget {
  const environment = getOptionalServerEnvironmentVariable(
    "TIKTOK_SHOP_ENVIRONMENT",
  );
  const externalShopId = getOptionalServerEnvironmentVariable(
    "TIKTOK_SHOP_SHOP_ID",
  );
  if (
    (environment !== "sandbox" && environment !== "production") ||
    !externalShopId ||
    !/^[0-9]{1,160}$/.test(externalShopId)
  ) {
    throw new Error("Configuração da loja TikTok Shop inválida.");
  }
  return { environment, externalShopId };
}

export function isTikTokAfterSalesEnabled(): boolean {
  return (
    getOptionalServerEnvironmentVariable("TIKTOK_SHOP_AFTER_SALES_ENABLED") ===
    "true"
  );
}

export function isTikTokLogisticsEnabled(): boolean {
  return (
    getOptionalServerEnvironmentVariable("TIKTOK_SHOP_LOGISTICS_ENABLED") ===
    "true"
  );
}

export function isTikTokFinanceEnabled() {
  return (
    isTikTokShopAuthorizationEnabled() &&
    getOptionalServerEnvironmentVariable("TIKTOK_SHOP_FINANCE_ENABLED") ===
      "true"
  );
}

export function isTikTokReconciliationEnabled() {
  return (
    isTikTokShopAuthorizationEnabled() &&
    getOptionalServerEnvironmentVariable(
      "TIKTOK_SHOP_RECONCILIATION_ENABLED",
    ) === "true"
  );
}

export function readTikTokShopAuthorizationSettings() {
  const target = readTikTokShopTarget();
  const redirects = getRequiredServerEnvironmentVariable(
    "TIKTOK_SHOP_REDIRECT_URI",
  );
  const callback = new URL(redirects);
  const adminOrigin = new URL(
    getRequiredServerEnvironmentVariable("BETTER_AUTH_URL"),
  ).origin;
  const encodedKey = getRequiredServerEnvironmentVariable(
    "TIKTOK_SHOP_CREDENTIALS_KEY",
  );
  const key = Buffer.from(encodedKey, "base64");

  if (
    callback.href !== new URL(TIKTOK_SHOP_CALLBACK_PATH, adminOrigin).href ||
    callback.protocol !== "https:" ||
    key.length !== 32 ||
    encodedKey !== key.toString("base64")
  ) {
    throw new Error("Configuração da autorização TikTok Shop inválida.");
  }

  return { target, key };
}
