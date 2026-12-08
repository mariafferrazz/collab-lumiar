import "server-only";

import sharp from "sharp";
import { database } from "@/lib/server/database";
import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";
import { readMediaVariant } from "@/lib/server/media/repository";
import { getVerifiedPrivateMediaBytes } from "@/lib/server/media/storage";
import { getTikTokShopAccess, TikTokShopAccessError } from "./access";
import { createTikTokCatalogService } from "./catalog";
import { TikTokCatalogError } from "./catalog-model";
import { createTikTokCatalogStore } from "./catalog-store";

export const isTikTokPublishingEnabled = () =>
  getOptionalServerEnvironmentVariable("TIKTOK_SHOP_PUBLISH_ENABLED") ===
  "true";

export async function getTikTokCatalog() {
  const { provider, connectionId, accessToken, shopCipher } =
    await getTikTokShopAccess().catch((error: unknown) => {
      if (error instanceof TikTokShopAccessError)
        throw new TikTokCatalogError(error.message);
      throw error;
    });
  return createTikTokCatalogService({
    store: createTikTokCatalogStore(database, connectionId),
    provider,
    accessToken,
    shopCipher,
    publishEnabled: isTikTokPublishingEnabled(),
    async photoBytes(photo) {
      const variant = await readMediaVariant({
        assetId: photo.assetId,
        kind: "large",
        access: "admin",
      });
      if (!variant || variant.sha256 !== photo.sha256) {
        throw new TikTokCatalogError(
          "Uma imagem mudou durante a preparação. Revise a prévia.",
        );
      }
      const original = await getVerifiedPrivateMediaBytes(
        variant.objectKey,
        photo.sha256,
      );
      const jpeg = await sharp(original)
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 85 })
        .toBuffer();
      if (jpeg.length > 10 * 1024 * 1024)
        throw new TikTokCatalogError(
          "Uma imagem ultrapassa o limite de 10 MB.",
        );
      return jpeg;
    },
  });
}
