import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface TikTokShopCredentials {
  accessToken: string;
  refreshToken: string;
  shopCipher: string;
  openId?: string;
}

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function aad(connectionId: string) {
  return Buffer.from(
    ["collab", "tiktok_shop", VERSION, connectionId].join(":"),
  );
}

export function sealTikTokShopCredentials(
  key: Buffer,
  connectionId: string,
  value: TikTokShopCredentials,
) {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_LENGTH,
  });
  cipher.setAAD(aad(connectionId));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function openTikTokShopCredentials(
  key: Buffer,
  connectionId: string,
  envelope: string,
): TikTokShopCredentials {
  try {
    const [version, encodedIv, encodedTag, encodedData, ...extra] =
      envelope.split(".");
    if (
      version !== VERSION ||
      !encodedIv ||
      !encodedTag ||
      !encodedData ||
      extra.length
    ) {
      throw new Error("Formato inválido");
    }
    const iv = Buffer.from(encodedIv, "base64url");
    const tag = Buffer.from(encodedTag, "base64url");
    const data = Buffer.from(encodedData, "base64url");
    if (
      iv.length !== IV_LENGTH ||
      tag.length !== TAG_LENGTH ||
      encodedIv !== iv.toString("base64url") ||
      encodedTag !== tag.toString("base64url") ||
      encodedData !== data.toString("base64url")
    ) {
      throw new Error("Formato inválido");
    }
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAAD(aad(connectionId));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(data),
      decipher.final(),
    ]).toString("utf8");
    const value: unknown = JSON.parse(plaintext);
    if (
      typeof value !== "object" ||
      value === null ||
      !("accessToken" in value) ||
      typeof value.accessToken !== "string" ||
      !value.accessToken ||
      !("refreshToken" in value) ||
      typeof value.refreshToken !== "string" ||
      !value.refreshToken ||
      !("shopCipher" in value) ||
      typeof value.shopCipher !== "string" ||
      !value.shopCipher ||
      ("openId" in value && (typeof value.openId !== "string" || !value.openId))
    ) {
      throw new Error("Conteúdo inválido");
    }
    return {
      accessToken: value.accessToken,
      refreshToken: value.refreshToken,
      shopCipher: value.shopCipher,
      openId:
        "openId" in value && typeof value.openId === "string"
          ? value.openId
          : undefined,
    };
  } catch {
    throw new Error("As credenciais TikTok Shop não puderam ser abertas.");
  }
}
