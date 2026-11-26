import { spawn, spawnSync } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

import {
  resolveDockerExecutable,
  withDockerBinaryPath,
} from "./lib/docker-executable.mjs";
import {
  buildLocalAdminProcessEnvironment,
  ensureLocalAdminEnvironment,
  readLocalAdminEnvironment,
} from "./lib/local-admin-environment";
import { warmLocalPreview } from "./lib/local-preview-warmup.mjs";
import {
  acquireStartupLock,
  archiveStaleFile,
  classifyLocalServerState,
  createControlCredentials,
  createLocalControlServer,
  inspectWindowsLocalProcesses,
  probeController,
  probeManagedApplication,
  readControlRecord,
  releaseStartupLock,
  removeControlRecord,
  requestManagedShutdown,
  resolveLocalServerPaths,
  waitForManagedApplication,
  waitForManagedShutdown,
  writeControlRecord,
} from "./lib/local-server-supervisor.mjs";
import { waitForPostgresSql } from "./lib/postgres-readiness.mjs";

const projectRoot = process.cwd();
const composeFile = path.resolve(
  projectRoot,
  "compose.postgres-local-admin.yml",
);
const composeProject = "collab-local-admin";
const mediaComposeFile = path.resolve(projectRoot, "compose.media-local.yml");
const mediaComposeProject = "collab-local-media";
const dockerExecutable = resolveDockerExecutable();

function fail(message: string): never {
  throw new Error(message);
}

function dockerCompose(
  environmentPath: string,
  environment: NodeJS.ProcessEnv,
  arguments_: string[],
  stdio: "inherit" | "pipe" = "inherit",
) {
  return spawnSync(
    dockerExecutable,
    [
      "compose",
      "--env-file",
      environmentPath,
      "-f",
      composeFile,
      "-p",
      composeProject,
      ...arguments_,
    ],
    {
      cwd: projectRoot,
      env: withDockerBinaryPath(environment, dockerExecutable),
      stdio,
      encoding: stdio === "pipe" ? "utf8" : undefined,
    },
  );
}

function dockerMediaCompose(
  environmentPath: string,
  environment: NodeJS.ProcessEnv,
  arguments_: string[],
  stdio: "inherit" | "pipe" = "inherit",
) {
  return spawnSync(
    dockerExecutable,
    [
      "compose",
      "--env-file",
      environmentPath,
      "-f",
      mediaComposeFile,
      "-p",
      mediaComposeProject,
      ...arguments_,
    ],
    {
      cwd: projectRoot,
      env: withDockerBinaryPath(environment, dockerExecutable),
      stdio,
      encoding: stdio === "pipe" ? "utf8" : undefined,
    },
  );
}

async function waitForLocalMedia(environment: NodeJS.ProcessEnv) {
  const client = new S3Client({
    endpoint: environment.MEDIA_S3_ENDPOINT,
    region: environment.MEDIA_S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: environment.MEDIA_S3_ACCESS_KEY_ID ?? "",
      secretAccessKey: environment.MEDIA_S3_SECRET_ACCESS_KEY ?? "",
    },
    maxAttempts: 1,
  });
  try {
    for (const delayMs of [0, 250, 500, 1000, 1500, 2500, 4000]) {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      try {
        await client.send(
          new HeadBucketCommand({ Bucket: environment.MEDIA_S3_BUCKET }),
        );
        return;
      } catch {
        // O emulador pode estar executando antes de aceitar requisições S3.
      }
    }
  } finally {
    client.destroy();
  }
  fail("O armazenamento S3 local não ficou pronto em loopback.");
}

function assertDockerAvailable(environment: NodeJS.ProcessEnv) {
  const docker = spawnSync(dockerExecutable, ["--version"], {
    encoding: "utf8",
    env: withDockerBinaryPath(environment, dockerExecutable),
    stdio: "pipe",
  });
  const compose = spawnSync(dockerExecutable, ["compose", "version"], {
    encoding: "utf8",
    env: withDockerBinaryPath(environment, dockerExecutable),
    stdio: "pipe",
  });

  if (docker.status !== 0 || compose.status !== 0) {
    fail("Abra o Docker Desktop e aguarde até ele indicar que está pronto.");
  }
}

function runTsxScript(script: string, environment: NodeJS.ProcessEnv) {
  const tsxCli = path.resolve(
    projectRoot,
    "node_modules",
    "tsx",
    "dist",
    "cli.mjs",
  );
  const result = spawnSync(process.execPath, [tsxCli, script], {
    cwd: projectRoot,
    env: environment,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    fail("A preparação local foi interrompida com segurança.");
  }
}

async function fileExists(filePath: string) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function observeLocalServer({ ignoreStartLock = false } = {}) {
  const paths = resolveLocalServerPaths({ projectRoot });
  const [control, hasNextLock, hasStartLock] = await Promise.all([
    readControlRecord(paths, projectRoot),
    fileExists(paths.nextLockFile),
    fileExists(paths.startLockFile),
  ]);
  const controller =
    control.state === "valid"
      ? await probeController(control.record)
      : { ok: false };
  const application =
    control.state === "valid"
      ? await probeManagedApplication(control.record)
      : { ok: false, serverPid: null };
  const processes = inspectWindowsLocalProcesses({ projectRoot });
  const state = classifyLocalServerState({
    controlState: control.state as "valid" | "invalid" | "missing",
    controllerHealthy: controller.ok,
    applicationHealthy: application.ok,
    listener: processes.listener,
    projectProcesses: processes.projectProcesses,
    hasNextLock,
    hasStartLock: ignoreStartLock ? false : hasStartLock,
  });

  return {
    application,
    control,
    controller,
    paths,
    processes,
    state,
  };
}

function stateMessage(state: string) {
  if (state === "inconsistent") {
    return "O controle e o processo local não correspondem. Encerre o terminal antigo com Ctrl+C; quando não houver processo na porta 3000, execute npm run local:recover.";
  }
  if (state === "unmanaged-collab") {
    return "Existe uma instância da COLLAB iniciada fora do supervisor. Encerre-a com Ctrl+C no terminal de origem; nenhum processo foi finalizado automaticamente.";
  }
  if (state === "port-conflict") {
    return "A porta 3000 pertence a outro processo. Encerre esse aplicativo no terminal de origem; a COLLAB não finalizará processos desconhecidos.";
  }
  if (state === "stale") {
    return "Há arquivos de controle obsoletos sem uma instância saudável. Execute npm run local:recover antes de iniciar novamente.";
  }
  return "O estado do servidor local não permite esta operação.";
}

async function setupLocalEnvironment() {
  const configuration = await ensureLocalAdminEnvironment();
  const environment = buildLocalAdminProcessEnvironment(
    configuration.environment,
  );
  assertDockerAvailable(environment);

  const start = dockerCompose(configuration.path, environment, [
    "up",
    "--detach",
    "--wait",
    "--wait-timeout",
    "60",
  ]);
  if (start.status !== 0) {
    fail("O PostgreSQL local não ficou saudável.");
  }

  const mediaStart = dockerMediaCompose(configuration.path, environment, [
    "up",
    "--detach",
    "--wait",
    "--wait-timeout",
    "60",
  ]);
  if (mediaStart.status !== 0) {
    fail("O armazenamento S3 local não iniciou.");
  }
  await waitForLocalMedia(environment);

  const readiness = await waitForPostgresSql(
    configuration.environment.DATABASE_URL,
  );
  runTsxScript("scripts/db-migrate-local-admin.ts", environment);
  console.log(
    `[local-admin] PostgreSQL ${readiness.version} local pronto; ` +
      `configuração ${configuration.created ? "criada" : "preservada"} fora do Git.`,
  );
  console.log(
    "[local-admin] Armazenamento privado S3 local pronto em 127.0.0.1; volume persistente separado.",
  );

  return { environment };
}

async function startApplication() {
  const initial = await observeLocalServer();
  if (initial.state === "healthy") {
    console.log(
      "[local-admin] A instância gerenciada já está saudável em http://localhost:3000/entrar; nenhuma duplicata foi criada.",
    );
    return;
  }
  if (initial.state !== "idle") fail(stateMessage(initial.state));

  const startupOwner = await acquireStartupLock(initial.paths, projectRoot);
  let startupLockReleased = false;
  let controlServer: { port: number; close: () => Promise<void> } | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  let instanceId: string | undefined;
  let shutdownRequested = false;

  const releaseLock = async () => {
    if (startupLockReleased) return;
    await releaseStartupLock(initial.paths, startupOwner);
    startupLockReleased = true;
  };
  const shutdownChild = () => {
    if (shutdownRequested || !child || child.exitCode !== null) return;
    shutdownRequested = true;
    console.log(
      "[local-admin] Encerrando somente a instância gerenciada da COLLAB...",
    );
    child.kill("SIGINT");
  };
  const handleSignal = () => shutdownChild();

  try {
    const rechecked = await observeLocalServer({ ignoreStartLock: true });
    if (rechecked.state !== "idle") fail(stateMessage(rechecked.state));

    const { environment } = await setupLocalEnvironment();
    const credentials = createControlCredentials();
    instanceId = credentials.instanceId;
    const startedAt = new Date().toISOString();
    controlServer = await createLocalControlServer({
      ...credentials,
      onShutdown: shutdownChild,
    });

    const nextCli = path.resolve(
      projectRoot,
      "node_modules",
      "next",
      "dist",
      "bin",
      "next",
    );
    child = spawn(
      process.execPath,
      [nextCli, "dev", "--hostname", "127.0.0.1", "--port", "3000"],
      {
        cwd: projectRoot,
        env: {
          ...environment,
          COLLAB_LOCAL_SERVER_INSTANCE_ID: credentials.instanceId,
          COLLAB_LOCAL_SERVER_STARTED_AT: startedAt,
        },
        stdio: "inherit",
      },
    );
    if (!child.pid) fail("O processo Next.js local não pôde ser iniciado.");

    const childOutcome = new Promise<{
      code: number;
      error?: Error;
    }>((resolve) => {
      child?.once("error", (error) => resolve({ code: 1, error }));
      child?.once("exit", (code, signal) =>
        resolve({ code: signal ? 0 : (code ?? 1) }),
      );
    });
    const record = {
      version: 1,
      application: "collab-local-admin",
      projectRoot,
      instanceId: credentials.instanceId,
      controlToken: credentials.controlToken,
      controllerPid: process.pid,
      launcherPid: child.pid,
      controlPort: controlServer.port,
      startedAt,
    };
    await writeControlRecord(initial.paths, record);

    process.once("SIGINT", handleSignal);
    process.once("SIGTERM", handleSignal);
    const health = await Promise.race([
      waitForManagedApplication(record, child),
      childOutcome.then(({ error }) => {
        throw error ?? new Error("O Next.js encerrou durante a inicialização.");
      }),
    ]);
    await releaseLock();
    console.log(
      `[local-admin] DESENVOLVIMENTO LOCAL pronto (PID ${health.serverPid}): http://localhost:3000/entrar`,
    );

    try {
      const { routes, totalMs } = await warmLocalPreview({
        expectedInstanceId: credentials.instanceId,
      });
      console.log(
        `[local-admin] Prévia aquecida em ${Math.round(totalMs)} ms: ${routes
          .map(({ route }) => route)
          .join(", ")}`,
      );
    } catch {
      console.warn(
        "[local-admin] A identidade já foi confirmada, mas o pré-aquecimento das páginas não terminou.",
      );
    }

    const outcome = await childOutcome;
    if (outcome.error) throw outcome.error;
    process.exitCode = outcome.code;
  } finally {
    process.removeListener("SIGINT", handleSignal);
    process.removeListener("SIGTERM", handleSignal);
    shutdownChild();
    if (instanceId) {
      await removeControlRecord(initial.paths, instanceId).catch(
        () => undefined,
      );
    }
    await controlServer?.close().catch(() => undefined);
    await releaseLock().catch(() => undefined);
  }
}

async function stopLocalDatabase() {
  const configuration = await readLocalAdminEnvironment();
  const environment = buildLocalAdminProcessEnvironment(
    configuration.environment,
  );
  assertDockerAvailable(environment);
  const mediaStop = dockerMediaCompose(configuration.path, environment, [
    "down",
    "--remove-orphans",
    "--timeout",
    "5",
  ]);
  if (mediaStop.status !== 0) {
    fail("Não foi possível encerrar o armazenamento local.");
  }
  const stop = dockerCompose(configuration.path, environment, [
    "down",
    "--remove-orphans",
    "--timeout",
    "5",
  ]);
  if (stop.status !== 0) fail("Não foi possível encerrar o banco local.");
  console.log(
    "[local-admin] Banco e armazenamento locais encerrados; volumes persistentes preservados.",
  );
}

async function stopLocalEnvironment() {
  const observation = await observeLocalServer();
  if (observation.state === "healthy") {
    if (observation.control.state !== "valid") {
      return fail("O registro gerenciado ficou inconsistente.");
    }
    await requestManagedShutdown(observation.control.record);
    await waitForManagedShutdown(observation.control.record);
    console.log("[local-admin] Servidor web gerenciado encerrado.");
  } else if (observation.state !== "idle") {
    return fail(stateMessage(observation.state));
  }
  await stopLocalDatabase();
}

async function showStatus() {
  const observation = await observeLocalServer();
  if (
    observation.state === "healthy" &&
    observation.control.state === "valid"
  ) {
    console.log(
      `[local-admin] Site: saudável em http://localhost:3000 (PID ${observation.application.serverPid}, iniciado em ${observation.control.record.startedAt}).`,
    );
  } else if (observation.state === "idle") {
    console.log("[local-admin] Site: inativo; porta 3000 livre.");
  } else {
    console.log(`[local-admin] Site: ${observation.state}.`);
    console.log(`[local-admin] ${stateMessage(observation.state)}`);
  }

  const configuration = await readLocalAdminEnvironment();
  const environment = buildLocalAdminProcessEnvironment(
    configuration.environment,
  );
  assertDockerAvailable(environment);
  const status = dockerCompose(
    configuration.path,
    environment,
    ["ps"],
    "inherit",
  );
  if (status.status !== 0) fail("Não foi possível consultar o ambiente local.");
  const mediaStatus = dockerMediaCompose(
    configuration.path,
    environment,
    ["ps"],
    "inherit",
  );
  if (mediaStatus.status !== 0) {
    fail("Não foi possível consultar o armazenamento local.");
  }
}

async function recoverLocalServer() {
  const observation = await observeLocalServer();
  if (
    observation.controller.ok ||
    observation.processes.listener ||
    observation.processes.projectProcesses.length > 0
  ) {
    fail(
      "A recuperação foi recusada porque ainda existe um processo ou listener. Encerre-o no terminal de origem e tente novamente.",
    );
  }

  const archived = (
    await Promise.all([
      archiveStaleFile(observation.paths.controlFile),
      archiveStaleFile(observation.paths.startLockFile),
      archiveStaleFile(observation.paths.nextLockFile),
    ])
  ).filter(Boolean);
  if (archived.length === 0) {
    console.log(
      "[local-admin] Nenhum controle obsoleto precisava ser recuperado.",
    );
    return;
  }
  console.log(
    `[local-admin] Recuperação segura concluída: ${archived.length} arquivo(s) obsoleto(s) arquivado(s); nenhum processo ou dado foi removido.`,
  );
}

async function resetLocalDatabase() {
  const confirmation = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await confirmation.question(
    'Digite exatamente "APAGAR DADOS LOCAIS" para remover somente o banco local da COLLAB: ',
  );
  confirmation.close();
  if (answer !== "APAGAR DADOS LOCAIS") {
    console.log("[local-admin] Limpeza cancelada; nenhum dado foi removido.");
    return;
  }

  const configuration = await readLocalAdminEnvironment();
  const environment = buildLocalAdminProcessEnvironment(
    configuration.environment,
  );
  assertDockerAvailable(environment);
  const reset = dockerCompose(configuration.path, environment, [
    "down",
    "--volumes",
    "--remove-orphans",
    "--timeout",
    "5",
  ]);
  if (reset.status !== 0) fail("A limpeza local não foi concluída.");
  console.log(
    "[local-admin] Volume local removido. Nenhum banco externo foi acessado.",
  );
}

async function main() {
  const command = process.argv[2];
  if (command === "setup") return setupLocalEnvironment();
  if (command === "start") return startApplication();
  if (command === "stop") return stopLocalEnvironment();
  if (command === "status") return showStatus();
  if (command === "recover") return recoverLocalServer();
  if (command === "reset") return resetLocalDatabase();
  return fail("Comando local inválido.");
}

main().catch((error) => {
  console.error(
    `[local-admin] ${
      error instanceof Error ? error.message : "Falha segura no ambiente local."
    }`,
  );
  process.exitCode = 1;
});
