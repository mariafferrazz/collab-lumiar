import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  classifyLocalServerState,
  createControlCredentials,
  createLocalControlServer,
  readControlRecord,
  resolveLocalServerPaths,
  writeControlRecord,
} from "../scripts/lib/local-server-supervisor.mjs";

test("classifica instância saudável, conflitos e resíduos sem assumir identidade", () => {
  assert.equal(classifyLocalServerState({ controlState: "missing" }), "idle");
  assert.equal(
    classifyLocalServerState({
      controlState: "valid",
      controllerHealthy: true,
      applicationHealthy: true,
    }),
    "healthy",
  );
  assert.equal(
    classifyLocalServerState({
      controlState: "valid",
      controllerHealthy: true,
      applicationHealthy: false,
    }),
    "inconsistent",
  );
  assert.equal(
    classifyLocalServerState({
      controlState: "missing",
      listener: { belongsToProject: false },
    }),
    "port-conflict",
  );
  assert.equal(
    classifyLocalServerState({
      controlState: "missing",
      projectProcesses: [{ pid: 123 }],
    }),
    "unmanaged-collab",
  );
  assert.equal(
    classifyLocalServerState({
      controlState: "missing",
      hasNextLock: true,
    }),
    "stale",
  );
});

test("canal privado exige token e encerra somente por solicitação autenticada", async () => {
  const credentials = createControlCredentials();
  let shutdownCount = 0;
  const server = await createLocalControlServer({
    ...credentials,
    onShutdown: () => {
      shutdownCount += 1;
    },
  });

  try {
    const unauthorized = await fetch(`http://127.0.0.1:${server.port}/status`);
    assert.equal(unauthorized.status, 404);

    const status = await fetch(`http://127.0.0.1:${server.port}/status`, {
      headers: { authorization: `Bearer ${credentials.controlToken}` },
    });
    assert.equal(status.status, 200);
    assert.equal((await status.json()).instanceId, credentials.instanceId);

    const shutdown = await fetch(`http://127.0.0.1:${server.port}/shutdown`, {
      method: "POST",
      headers: { authorization: `Bearer ${credentials.controlToken}` },
    });
    assert.equal(shutdown.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(shutdownCount, 1);
  } finally {
    await server.close();
  }
});

test("registro privado fica vinculado ao diretório exato do projeto", async () => {
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), "collab-control-"));
  const projectRoot = path.join(temporaryRoot, "project");
  const paths = resolveLocalServerPaths({
    environment: { LOCALAPPDATA: temporaryRoot },
    projectRoot,
  });
  const credentials = createControlCredentials();
  const record = {
    version: 1,
    application: "collab-local-admin",
    projectRoot,
    ...credentials,
    controllerPid: 100,
    launcherPid: 101,
    controlPort: 30_001,
    startedAt: new Date().toISOString(),
  };

  try {
    await writeControlRecord(paths, record);
    const valid = await readControlRecord(paths, projectRoot);
    assert.equal(valid.state, "valid");
    const wrongProject = await readControlRecord(
      paths,
      path.join(temporaryRoot, "other-project"),
    );
    assert.equal(wrongProject.state, "invalid");
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
