import "server-only";

import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";

export const instagramGraph = "https://graph.instagram.com";
export const instagramApiVersion = "v27.0";
export const instagramReadScope = "instagram_business_basic";
export const instagramCallbackPath = "/api/instagram/callback";

export type InstagramCredentials = {
  userId: string;
  accessToken: string;
  issuedAt: number;
  expiresAt: number;
};

type InstagramOAuthConfig = {
  appId: string;
  appSecret: string;
  redirectUri: string;
};

export async function readInstagramCredentials(
  path: string,
): Promise<InstagramCredentials> {
  if (!isAbsolute(path))
    throw new Error("O arquivo privado exige um caminho absoluto.");
  const data = JSON.parse(
    await readFile(path, "utf8"),
  ) as Partial<InstagramCredentials> | null;
  if (
    !data ||
    typeof data.userId !== "string" ||
    !/^\d+$/u.test(data.userId) ||
    typeof data.accessToken !== "string" ||
    !/^\S+$/u.test(data.accessToken) ||
    !Number.isSafeInteger(data.issuedAt) ||
    !Number.isSafeInteger(data.expiresAt) ||
    (data.expiresAt ?? 0) <= (data.issuedAt ?? 0)
  ) {
    throw new Error("Credencial do Instagram inválida.");
  }
  return data as InstagramCredentials;
}

export function instagramAuthorizationUrl(
  config: InstagramOAuthConfig,
  state: string,
): URL {
  const redirect = new URL(config.redirectUri);
  if (
    redirect.protocol !== "https:" ||
    redirect.pathname !== instagramCallbackPath ||
    redirect.username ||
    redirect.password ||
    redirect.search ||
    redirect.hash ||
    !/^\d+$/u.test(config.appId)
  ) {
    throw new Error(
      "Configure o ID do app Instagram e a URL HTTPS de retorno.",
    );
  }
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: instagramReadScope,
    enable_fb_login: "false",
    state,
  }).toString();
  return url;
}

async function metaRequest<T>(url: URL, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok)
    throw new Error("A Meta recusou a solicitação do Instagram.");
  return response.json() as Promise<T>;
}

function longLivedToken(data: { access_token?: string; expires_in?: number }) {
  if (
    typeof data.access_token !== "string" ||
    !/^\S+$/u.test(data.access_token) ||
    typeof data.expires_in !== "number" ||
    !Number.isSafeInteger(data.expires_in) ||
    data.expires_in <= 0
  ) {
    throw new Error("A Meta devolveu um token ou prazo inválido.");
  }
  const issuedAt = Date.now();
  return {
    accessToken: data.access_token,
    issuedAt,
    expiresAt: issuedAt + data.expires_in * 1000,
  };
}

export async function exchangeInstagramCode(
  config: InstagramOAuthConfig,
  code: string,
): Promise<InstagramCredentials> {
  type ShortToken = { access_token?: string; permissions?: string | string[] };
  const result = await metaRequest<ShortToken & { data?: ShortToken[] }>(
    new URL("https://api.instagram.com/oauth/access_token"),
    {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.appId,
        client_secret: config.appSecret,
        grant_type: "authorization_code",
        redirect_uri: config.redirectUri,
        code,
      }),
    },
  );
  const short = result.data?.[0] ?? result;
  const scopes =
    typeof short.permissions === "string"
      ? short.permissions.split(",").map((scope) => scope.trim())
      : short.permissions;
  if (
    !short.access_token ||
    scopes?.length !== 1 ||
    scopes[0] !== instagramReadScope
  ) {
    throw new Error("Autorize somente a leitura do perfil e das publicações.");
  }

  const exchange = new URL("/access_token", instagramGraph);
  exchange.search = new URLSearchParams({
    grant_type: "ig_exchange_token",
    client_secret: config.appSecret,
    access_token: short.access_token,
  }).toString();
  const token = longLivedToken(await metaRequest(exchange));

  type Profile = { user_id?: string; username?: string };
  const profileUrl = new URL(`/${instagramApiVersion}/me`, instagramGraph);
  profileUrl.searchParams.set("fields", "user_id,username");
  const reply = await metaRequest<Profile & { data?: Profile[] }>(profileUrl, {
    headers: { Authorization: `Bearer ${token.accessToken}` },
  });
  const profile = reply.data?.[0] ?? reply;
  if (
    profile.username?.toLowerCase() !== "lojacollablumiar" ||
    typeof profile.user_id !== "string" ||
    !/^\d+$/u.test(profile.user_id)
  ) {
    throw new Error("A conta autorizada não é @lojacollablumiar.");
  }
  return { userId: profile.user_id, ...token };
}

export async function refreshInstagramCredentials(
  credentials: InstagramCredentials,
  now = Date.now(),
): Promise<InstagramCredentials> {
  const day = 86_400_000;
  if (now >= credentials.expiresAt)
    throw new Error("O token expirou. Autorize novamente.");
  if (
    now - credentials.issuedAt < day ||
    credentials.expiresAt - now > 14 * day
  ) {
    return credentials;
  }
  const url = new URL("/refresh_access_token", instagramGraph);
  url.search = new URLSearchParams({
    grant_type: "ig_refresh_token",
    access_token: credentials.accessToken,
  }).toString();
  return {
    userId: credentials.userId,
    ...longLivedToken(await metaRequest(url)),
  };
}
