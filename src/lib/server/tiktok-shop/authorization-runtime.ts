import "server-only";

import { database } from "@/lib/server/database";
import { createTikTokShopAuthorization } from "./authorization";
import { readTikTokShopAuthorizationSettings } from "./authorization-settings";
import { createTikTokShopAuthorizationStore } from "./authorization-store";
import { createTikTokShopClient } from "./client";

export function getTikTokShopAuthorization() {
  return createTikTokShopAuthorization(
    createTikTokShopAuthorizationStore(database),
    createTikTokShopClient(),
    readTikTokShopAuthorizationSettings(),
  );
}
