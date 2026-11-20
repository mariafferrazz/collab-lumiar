import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

import { warmLocalPreview } from "../scripts/lib/local-preview-warmup.mjs";

test("aquece somente rotas locais e consome as respostas", async () => {
  const requestedRoutes: string[] = [];
  const instanceId = "11111111-1111-4111-8111-111111111111";
  const server = createServer((request, response) => {
    requestedRoutes.push(request.url ?? "");
    if (request.url === "/api/local-health") {
      response.writeHead(200, {
        "content-type": "application/json",
        "x-collab-local-instance": instanceId,
      });
      response.end(
        JSON.stringify({
          application: "collab-local-admin",
          instanceId,
          status: "ready",
        }),
      );
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>COLLAB local</title>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const result = await warmLocalPreview({
      baseUrl: `http://127.0.0.1:${address.port}`,
      expectedInstanceId: instanceId,
    });
    assert.equal(result.instanceId, instanceId);
    assert.deepEqual(requestedRoutes, ["/api/local-health", "/entrar", "/"]);
    assert.deepEqual(
      result.routes.map(({ route, status }) => ({ route, status })),
      [
        { route: "/entrar", status: 200 },
        { route: "/", status: 200 },
      ],
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("recusa aquecer uma instância local diferente da esperada", async () => {
  const observed = "22222222-2222-4222-8222-222222222222";
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      "content-type": "application/json",
      "x-collab-local-instance": observed,
    });
    response.end(
      JSON.stringify({
        application: "collab-local-admin",
        instanceId: observed,
        status: "ready",
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    await assert.rejects(
      warmLocalPreview({
        baseUrl: `http://127.0.0.1:${address.port}`,
        expectedInstanceId: "33333333-3333-4333-8333-333333333333",
      }),
      /outra instância/u,
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("recusa destino fora de loopback", async () => {
  await assert.rejects(
    warmLocalPreview({ baseUrl: "https://example.com" }),
    /somente servidor local/u,
  );
});
