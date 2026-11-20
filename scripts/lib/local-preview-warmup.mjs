import { performance } from "node:perf_hooks";

const DEFAULT_ROUTES = ["/entrar", "/"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const LOCAL_APPLICATION = "collab-local-admin";

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function requestRoute(url) {
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        headers: { "x-collab-local-warmup": "1" },
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
      });
      await response.arrayBuffer();
      if (response.status < 500) return response.status;
    } catch {
      if (attempt === 40) throw new Error("Servidor local indisponível.");
    }
    await wait(Math.min(100 * attempt, 1_000));
  }
  throw new Error("Servidor local indisponível.");
}

async function verifyServerIdentity(baseUrl, expectedInstanceId) {
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    try {
      const response = await fetch(new URL("/api/local-health", baseUrl), {
        cache: "no-store",
        signal: AbortSignal.timeout(2_000),
      });
      const body = await response.json().catch(() => null);
      const observedInstanceId = body?.instanceId;
      if (
        response.ok &&
        body?.application === LOCAL_APPLICATION &&
        body?.status === "ready" &&
        typeof observedInstanceId === "string" &&
        response.headers.get("x-collab-local-instance") === observedInstanceId
      ) {
        if (expectedInstanceId && observedInstanceId !== expectedInstanceId) {
          throw new Error(
            "A porta 3000 respondeu com outra instância da COLLAB.",
          );
        }
        return observedInstanceId;
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("outra instância")) {
        throw error;
      }
      if (attempt === 40) {
        throw new Error("O servidor local não confirmou sua identidade.");
      }
    }
    await wait(Math.min(100 * attempt, 1_000));
  }
  throw new Error("O servidor local não confirmou sua identidade.");
}

/**
 * @param {{
 *   baseUrl?: string;
 *   routes?: string[];
 *   expectedInstanceId?: string;
 * }} [options]
 */
export async function warmLocalPreview({
  baseUrl = "http://127.0.0.1:3000",
  routes = DEFAULT_ROUTES,
  expectedInstanceId,
} = {}) {
  const parsedBaseUrl = new URL(baseUrl);
  if (!LOCAL_HOSTS.has(parsedBaseUrl.hostname)) {
    throw new Error("O aquecimento aceita somente servidor local.");
  }
  if (routes.some((route) => !route.startsWith("/"))) {
    throw new Error("O aquecimento aceita somente rotas internas.");
  }

  const startedAt = performance.now();
  const instanceId = await verifyServerIdentity(
    parsedBaseUrl,
    expectedInstanceId,
  );
  const warmed = [];
  for (const route of routes) {
    warmed.push({
      route,
      status: await requestRoute(new URL(route, parsedBaseUrl)),
    });
  }

  return {
    instanceId,
    routes: warmed,
    totalMs: Number((performance.now() - startedAt).toFixed(2)),
  };
}
