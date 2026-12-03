import "server-only";

import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, isAbsolute, join } from "node:path";
import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";
import {
  exchangeInstagramCode,
  type InstagramCredentials,
  instagramAuthorizationUrl,
  instagramCallbackPath,
  readInstagramCredentials,
  refreshInstagramCredentials,
} from "@/lib/server/instagram-credentials";

async function saveCredentials(
  path: string,
  credentials: InstagramCredentials,
) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporaryFile = `${path}.${randomUUID()}`;
  try {
    await writeFile(temporaryFile, JSON.stringify(credentials), {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temporaryFile, path);
  } finally {
    await rm(temporaryFile, { force: true });
  }
}

async function main() {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData || !isAbsolute(localAppData))
    throw new Error("LOCALAPPDATA indisponível.");
  const path = join(localAppData, "COLLAB", "instagram", "credentials.json");
  if (process.argv[2] === "refresh") {
    const current = await readInstagramCredentials(path);
    const updated = await refreshInstagramCredentials(current);
    if (updated !== current) await saveCredentials(path, updated);
    console.log(
      updated === current
        ? "Renovação ainda não necessária."
        : "Token renovado.",
    );
    return;
  }
  if (process.argv[2] !== "authorize")
    throw new Error("Use authorize ou refresh.");

  const config = {
    appId: getRequiredServerEnvironmentVariable("INSTAGRAM_APP_ID"),
    appSecret: getRequiredServerEnvironmentVariable("INSTAGRAM_APP_SECRET"),
    redirectUri: getRequiredServerEnvironmentVariable("INSTAGRAM_REDIRECT_URI"),
  };
  const state = randomBytes(32).toString("base64url");
  const authorize = instagramAuthorizationUrl(config, state);
  let consumed = false;
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    const url = request.url?.startsWith(instagramCallbackPath)
      ? new URL(request.url, "http://127.0.0.1:3113")
      : new URL("http://127.0.0.1:3113/");
    if (request.method !== "GET" || url.pathname !== instagramCallbackPath) {
      response.writeHead(404).end("Página indisponível.");
      return;
    }
    if (consumed || url.searchParams.get("state") !== state) {
      response.writeHead(400).end("Autorização inválida. Volte ao terminal.");
      return;
    }
    consumed = true;
    clearTimeout(expiry);
    const code = url.searchParams.get("code");
    try {
      if (url.searchParams.has("error") || !code || code.length > 4096) {
        throw new Error("Autorização cancelada.");
      }
      const credentials = await exchangeInstagramCode(config, code);
      await saveCredentials(path, credentials);
      response.end("Conta COLLAB autorizada. Você pode fechar esta aba.");
      console.log(`Conta autorizada. Arquivo privado: ${path}`);
    } catch {
      process.exitCode = 1;
      response
        .writeHead(400)
        .end("A autorização não foi concluída. Confira a conta e permissões.");
      console.error(
        "Falha na autorização. A credencial anterior, se houver, foi preservada.",
      );
    } finally {
      server.close();
    }
  });
  const expiry = setTimeout(
    () => {
      console.error("O tempo de autorização expirou.");
      process.exitCode = 1;
      server.close();
    },
    10 * 60 * 1000,
  );
  expiry.unref();
  server.once("error", () => {
    clearTimeout(expiry);
    console.error("Não foi possível abrir a porta local 3113.");
    process.exitCode = 1;
  });
  server.listen(3113, "127.0.0.1", () => {
    console.log("A titular deve abrir este endereço no próprio navegador:");
    console.log(authorize.href);
  });
}

void main().catch(() => {
  console.error(
    "A operação não foi concluída. Confira a configuração privada e a validade do token.",
  );
  process.exitCode = 1;
});
