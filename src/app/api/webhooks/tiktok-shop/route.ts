import "server-only";

import { database } from "@/lib/server/database";
import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";
import {
  isTikTokShopAuthorizationEnabled,
  readTikTokShopTarget,
} from "@/lib/server/tiktok-shop/authorization-settings";
import { receiveTikTokShopWebhook } from "@/lib/server/tiktok-shop/webhook";
import { enqueueTikTokShopWebhook } from "@/lib/server/tiktok-shop/webhook-queue";

export async function POST(request: Request) {
  try {
    if (isTikTokShopAuthorizationEnabled()) {
      const target = readTikTokShopTarget();
      return await receiveTikTokShopWebhook(request, {
        appKey: getRequiredServerEnvironmentVariable("TIKTOK_SHOP_APP_KEY"),
        appSecret: getRequiredServerEnvironmentVariable(
          "TIKTOK_SHOP_APP_SECRET",
        ),
        persist: (event) => enqueueTikTokShopWebhook(database, target, event),
      });
    }
  } catch {
    // Configuration errors must not disclose provider credentials or payloads.
  }
  return Response.json(
    { received: false },
    {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
