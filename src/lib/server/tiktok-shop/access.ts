import "server-only";

import { and, eq } from "drizzle-orm";
import { salesChannelConnections as connections } from "@/db/schema/sales-channels";
import { tiktokShopAuthorizations as authorizations } from "@/db/schema/tiktok-shop";
import { database } from "@/lib/server/database";
import { getTikTokShopAuthorization } from "./authorization-runtime";
import { readTikTokShopAuthorizationSettings } from "./authorization-settings";
import { createTikTokShopClient } from "./client";
import { openTikTokShopCredentials } from "./credentials";

export class TikTokShopAccessError extends Error {}

export async function getTikTokShopAccess() {
  const provider = createTikTokShopClient();
  const { target, key } = readTikTokShopAuthorizationSettings();
  const readConnection = async () => {
    const [row] = await database
      .select({
        id: connections.id,
        sealed: authorizations.sealedCredentials,
        expiry: authorizations.accessExpiresAt,
      })
      .from(connections)
      .innerJoin(
        authorizations,
        eq(authorizations.connectionId, connections.id),
      )
      .where(
        and(
          eq(connections.channelCode, "tiktok_shop"),
          eq(connections.environment, target.environment),
          eq(connections.externalShopId, target.externalShopId),
          eq(connections.status, "active"),
        ),
      );
    return row;
  };
  let connection = await readConnection();
  if (
    connection?.expiry &&
    connection.expiry.getTime() <= Date.now() + 60_000
  ) {
    if ((await getTikTokShopAuthorization().check()) !== "checked") {
      throw new TikTokShopAccessError(
        "A autorização TikTok Shop está em renovação ou precisa ser refeita.",
      );
    }
    connection = await readConnection();
  }
  if (
    !connection?.sealed ||
    !connection.expiry ||
    connection.expiry.getTime() <= Date.now()
  ) {
    throw new TikTokShopAccessError(
      "Conecte ou reconecte a loja pelo painel TikTok Shop.",
    );
  }
  const { accessToken, shopCipher } = openTikTokShopCredentials(
    key,
    connection.id,
    connection.sealed,
  );
  return { provider, connectionId: connection.id, accessToken, shopCipher };
}
