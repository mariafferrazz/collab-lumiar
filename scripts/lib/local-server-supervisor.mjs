import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import path from "node:path";

export const LOCAL_SERVER_APPLICATION = "collab-local-admin";
export const LOCAL_SERVER_BASE_URL = "http://127.0.0.1:3000";
export const LOCAL_SERVER_PORT = 3000;
const CONTROL_VERSION = 1;

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function samePath(left, right) {
  const normalize = (value) =>
    path.resolve(value).replaceAll("\\", "/").toLowerCase();
  return normalize(left) === normalize(right);
}

function parseControlRecord(value, projectRoot) {
  if (
    !value ||
    typeof value !== "object" ||
    value.version !== CONTROL_VERSION ||
    value.application !== LOCAL_SERVER_APPLICATION ||
    !samePath(value.projectRoot ?? "", projectRoot) ||
    typeof value.instanceId !== "string" ||
    !/^[0-9a-f-]{36}$/iu.test(value.instanceId) ||
    typeof value.controlToken !== "string" ||
    !/^[0-9a-f]{64}$/iu.test(value.controlToken) ||
    !isPositiveInteger(value.controllerPid) ||
    !isPositiveInteger(value.launcherPid) ||
    !isPositiveInteger(value.controlPort) ||
    typeof value.startedAt !== "string"
  ) {
    throw new Error("O arquivo de controle do servidor local é inválido.");
  }

  return value;
}

/**
 * @param {{
 *   environment?: Record<string, string | undefined>;
 *   projectRoot?: string;
 * }} [options]
 */
export function resolveLocalServerPaths({
  environment = process.env,
  projectRoot = process.cwd(),
} = {}) {
  if (!environment.LOCALAPPDATA) {
    throw new Error(
      "LOCALAPPDATA não está disponível para o supervisor local.",
    );
  }
  const controlDirectory = path.join(
    environment.LOCALAPPDATA,
    "COLLAB",
    "local-admin",
  );
  return {
    controlDirectory,
    controlFile: path.join(controlDirectory, "server-control.json"),
    startLockFile: path.join(controlDirectory, "server-start.lock"),
    nextLockFile: path.join(projectRoot, ".next", "dev", "lock"),
  };
}

export async function readControlRecord(paths, projectRoot = process.cwd()) {
  try {
    const raw = JSON.parse(await readFile(paths.controlFile, "utf8"));
    return { state: "valid", record: parseControlRecord(raw, projectRoot) };
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return { state: "missing" };
    }
    return {
      state: "invalid",
      message:
        error instanceof Error
          ? error.message
          : "O arquivo de controle não pôde ser lido.",
    };
  }
}

export async function writeControlRecord(paths, record) {
  await mkdir(paths.controlDirectory, { recursive: true });
  const temporaryPath = `${paths.controlFile}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  await chmod(temporaryPath, 0o600).catch(() => undefined);
  await rename(temporaryPath, paths.controlFile);
}

export async function removeControlRecord(paths, instanceId) {
  const current = await readControlRecord(paths);
  if (current.state === "valid" && current.record.instanceId === instanceId) {
    await unlink(paths.controlFile).catch((error) => {
      if (!error || typeof error !== "object" || error.code !== "ENOENT") {
        throw error;
      }
    });
  }
}

export async function acquireStartupLock(paths, projectRoot = process.cwd()) {
  await mkdir(paths.controlDirectory, { recursive: true });
  const owner = {
    application: LOCAL_SERVER_APPLICATION,
    instanceId: randomUUID(),
    pid: process.pid,
    projectRoot: path.resolve(projectRoot),
    createdAt: new Date().toISOString(),
  };
  try {
    await writeFile(paths.startLockFile, `${JSON.stringify(owner)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await chmod(paths.startLockFile, 0o600).catch(() => undefined);
    return owner;
  } catch (error) {
    if (error && typeof error === "object" && error.code === "EEXIST") {
      throw new Error(
        "Outra inicialização local está em andamento ou deixou um lock obsoleto. Execute npm run local:status; se nenhum processo estiver ativo, use npm run local:recover.",
      );
    }
    throw error;
  }
}

export async function releaseStartupLock(paths, owner) {
  try {
    const current = JSON.parse(await readFile(paths.startLockFile, "utf8"));
    if (current.instanceId === owner.instanceId) {
      await unlink(paths.startLockFile);
    }
  } catch (error) {
    if (!error || typeof error !== "object" || error.code !== "ENOENT") {
      throw error;
    }
  }
}

export async function archiveStaleFile(filePath) {
  const archivedPath = `${filePath}.stale-${Date.now()}`;
  try {
    await rename(filePath, archivedPath);
    return archivedPath;
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function parsePowerShellJson(result) {
  if (result.status !== 0) {
    throw new Error("Não foi possível inspecionar os processos locais.");
  }
  const output = result.stdout?.trim();
  if (!output) return { listener: null, projectProcesses: [] };
  return JSON.parse(output);
}

export function inspectWindowsLocalProcesses({
  projectRoot = process.cwd(),
  port = LOCAL_SERVER_PORT,
} = {}) {
  if (process.platform !== "win32") {
    return { listener: null, projectProcesses: [] };
  }

  const script = String.raw`
$target = [IO.Path]::GetFullPath($env:COLLAB_INSPECT_PROJECT_ROOT)
$port = [int]$env:COLLAB_INSPECT_PORT
$currentPid = [int]$env:COLLAB_INSPECT_CURRENT_PID
function Describe-Process($item) {
  if ($null -eq $item) { return $null }
  $line = [string]$item.CommandLine
  $belongs = $line.IndexOf($target, [StringComparison]::OrdinalIgnoreCase) -ge 0
  $kind = 'other'
  if ($line -match 'scripts[\\/]local-admin\.ts.+start') { $kind = 'controller' }
  elseif ($line -match 'node_modules[\\/]next[\\/].*(dev|start)') { $kind = 'next' }
  elseif ($line -match '(npm|npm-cli).*(local:start|run dev)') { $kind = 'npm' }
  elseif ($line -match '(tsx|cli\.mjs)') { $kind = 'tsx' }
  [pscustomobject]@{
    pid = [int]$item.ProcessId
    parentPid = [int]$item.ParentProcessId
    createdAt = if ($item.CreationDate) { $item.CreationDate.ToString('o') } else { $null }
    executablePath = [string]$item.ExecutablePath
    belongsToProject = $belongs
    kind = $kind
  }
}
$all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
$currentChain = [Collections.Generic.HashSet[int]]::new()
$cursor = $currentPid
while ($cursor -gt 0 -and $currentChain.Add($cursor)) {
  $parent = $all | Where-Object ProcessId -eq $cursor | Select-Object -First 1
  if ($null -eq $parent) { break }
  $cursor = [int]$parent.ParentProcessId
}
$project = @($all | Where-Object {
  $_.CommandLine -and
  -not $currentChain.Contains([int]$_.ProcessId) -and
  $_.CommandLine.IndexOf($target, [StringComparison]::OrdinalIgnoreCase) -ge 0
} | ForEach-Object { Describe-Process $_ })
$connection = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$listener = $null
if ($connection) {
  $listenerProcess = $all | Where-Object ProcessId -eq $connection.OwningProcess | Select-Object -First 1
  $listener = Describe-Process $listenerProcess
  if ($listener) {
    $listener | Add-Member -NotePropertyName localAddress -NotePropertyValue ([string]$connection.LocalAddress)
    $listener | Add-Member -NotePropertyName port -NotePropertyValue $port
  }
}
[pscustomobject]@{ listener = $listener; projectProcesses = $project } | ConvertTo-Json -Depth 4 -Compress
`;

  return parsePowerShellJson(
    spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          COLLAB_INSPECT_PROJECT_ROOT: path.resolve(projectRoot),
          COLLAB_INSPECT_PORT: String(port),
          COLLAB_INSPECT_CURRENT_PID: String(process.pid),
        },
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 1024 * 1024,
      },
    ),
  );
}

export async function isPortAvailable(
  port = LOCAL_SERVER_PORT,
  host = "127.0.0.1",
) {
  return new Promise((resolve) => {
    const server = createTcpServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/**
 * @param {{
 *   controlState: "valid" | "invalid" | "missing";
 *   controllerHealthy?: boolean;
 *   applicationHealthy?: boolean;
 *   listener?: { belongsToProject?: boolean } | null;
 *   projectProcesses?: Array<{ pid?: number }>;
 *   hasNextLock?: boolean;
 *   hasStartLock?: boolean;
 * }} observation
 */
export function classifyLocalServerState({
  controlState,
  controllerHealthy = false,
  applicationHealthy = false,
  listener = null,
  projectProcesses = [],
  hasNextLock = false,
  hasStartLock = false,
}) {
  if (controlState === "valid" && controllerHealthy && applicationHealthy) {
    return "healthy";
  }
  if (controlState === "valid") return "inconsistent";
  if (listener?.belongsToProject || projectProcesses.length > 0) {
    return "unmanaged-collab";
  }
  if (listener) return "port-conflict";
  if (controlState === "invalid" || hasNextLock || hasStartLock) return "stale";
  return "idle";
}

function tokenMatches(expected, authorization) {
  const supplied = authorization?.replace(/^Bearer\s+/iu, "") ?? "";
  if (!/^[0-9a-f]{64}$/iu.test(supplied)) return false;
  return timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(supplied, "hex"),
  );
}

export async function createLocalControlServer({
  instanceId,
  controlToken,
  onShutdown,
}) {
  let shutdownRequested = false;
  const server = createHttpServer((request, response) => {
    if (!tokenMatches(controlToken, request.headers.authorization)) {
      response.writeHead(404).end();
      return;
    }
    if (request.method === "GET" && request.url === "/status") {
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": "application/json",
      });
      response.end(
        JSON.stringify({
          application: LOCAL_SERVER_APPLICATION,
          instanceId,
          controllerPid: process.pid,
        }),
      );
      return;
    }
    if (request.method === "POST" && request.url === "/shutdown") {
      if (!shutdownRequested) {
        shutdownRequested = true;
        setImmediate(() => void onShutdown());
      }
      response.writeHead(202, {
        "cache-control": "no-store",
        "content-type": "application/json",
      });
      response.end(JSON.stringify({ accepted: true }));
      return;
    }
    response.writeHead(404).end();
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("O canal de controle local não iniciou.");
  }
  return {
    port: address.port,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    signal: AbortSignal.timeout(options.timeoutMs ?? 2_000),
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

export async function probeController(record) {
  try {
    const { response, body } = await fetchJson(
      `http://127.0.0.1:${record.controlPort}/status`,
      { headers: { authorization: `Bearer ${record.controlToken}` } },
    );
    return {
      ok:
        response.ok &&
        body?.application === LOCAL_SERVER_APPLICATION &&
        body.instanceId === record.instanceId &&
        body.controllerPid === record.controllerPid,
    };
  } catch {
    return { ok: false };
  }
}

export async function probeManagedApplication(record) {
  try {
    const { response, body } = await fetchJson(
      `${LOCAL_SERVER_BASE_URL}/api/local-health`,
    );
    return {
      ok:
        response.ok &&
        body?.application === LOCAL_SERVER_APPLICATION &&
        body.instanceId === record.instanceId &&
        body.status === "ready",
      serverPid: isPositiveInteger(body?.pid) ? body.pid : null,
    };
  } catch {
    return { ok: false, serverPid: null };
  }
}

export async function waitForManagedApplication(
  record,
  child,
  { timeoutMs = 120_000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode) {
      throw new Error("O Next.js encerrou antes de confirmar sua identidade.");
    }
    const health = await probeManagedApplication(record);
    if (health.ok) return health;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("O Next.js local não confirmou identidade e prontidão.");
}

export async function requestManagedShutdown(record) {
  const { response, body } = await fetchJson(
    `http://127.0.0.1:${record.controlPort}/shutdown`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${record.controlToken}` },
      timeoutMs: 3_000,
    },
  );
  if (response.status !== 202 || body?.accepted !== true) {
    throw new Error("O supervisor local recusou o encerramento.");
  }
}

export async function waitForManagedShutdown(
  record,
  { timeoutMs = 15_000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [controller, portAvailable] = await Promise.all([
      probeController(record),
      isPortAvailable(),
    ]);
    if (!controller.ok && portAvailable) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    "O servidor não encerrou no prazo. Use Ctrl+C no terminal que executou local:start; nenhum processo foi forçado.",
  );
}

export function createControlCredentials() {
  return {
    instanceId: randomUUID(),
    controlToken: randomBytes(32).toString("hex"),
  };
}
