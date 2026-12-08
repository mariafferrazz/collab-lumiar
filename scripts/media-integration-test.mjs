import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

import {
  resolveDockerExecutable,
  withDockerBinaryPath,
} from "./lib/docker-executable.mjs";

const composeFile = path.resolve(process.cwd(), "compose.media-test.yml");
const suffix = randomBytes(6).toString("hex");
const projectName = `collab-media-test-${suffix}`;
const volumeName = `collab-media-test-${suffix}`;
const dockerExecutable = resolveDockerExecutable();

function dockerCompose(arguments_, environment, stdio = "inherit") {
  return spawnSync(
    dockerExecutable,
    ["compose", "-f", composeFile, "-p", projectName, ...arguments_],
    {
      cwd: process.cwd(),
      env: withDockerBinaryPath(environment, dockerExecutable),
      stdio,
      encoding: stdio === "pipe" ? "utf8" : undefined,
    },
  );
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Não foi possível selecionar uma porta local."));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function waitForBucket(client, phase) {
  const deadline = performance.now() + 60_000;
  let lastStatus;
  for (
    let remaining = deadline - performance.now();
    remaining > 0;
    remaining = deadline - performance.now()
  ) {
    try {
      await client.send(
        new HeadBucketCommand({ Bucket: "collab-media-test" }),
        {
          abortSignal: AbortSignal.timeout(
            Math.max(1, Math.min(3_000, Math.floor(remaining))),
          ),
        },
      );
      return;
    } catch (error) {
      lastStatus = error.$metadata?.httpStatusCode;
      if (
        lastStatus >= 400 &&
        lastStatus < 500 &&
        ![408, 429].includes(lastStatus)
      ) {
        throw new Error(
          `O bucket S3 descartável respondeu HTTP ${lastStatus} durante ${phase}.`,
        );
      }
      // O contêiner pode estar ativo antes de o Java servir a API do bucket.
      const timeLeft = deadline - performance.now();
      if (timeLeft > 0) await delay(Math.min(1_000, timeLeft));
    }
  }
  const detail = lastStatus
    ? `última resposta HTTP ${lastStatus}`
    : "sem resposta HTTP do bucket";
  throw new Error(
    `O S3 descartável não ficou pronto em 60 s após ${phase} (${detail}).`,
  );
}

function resolvePublishedPort(environment) {
  const result = dockerCompose(
    ["port", "s3mock-test", "9090"],
    environment,
    "pipe",
  );
  if (result.status !== 0) {
    throw new Error("A porta publicada do S3 descartável não foi descoberta.");
  }
  const output = result.stdout.trim();
  const match = /^(?:127\.0\.0\.1|\[::1\]):(\d+)$/u.exec(output);
  if (!match) {
    throw new Error("O S3 descartável não foi publicado somente em loopback.");
  }
  return Number(match[1]);
}

async function main() {
  const port = await findAvailablePort();
  const environment = {
    ...process.env,
    COLLAB_TEST_MEDIA_PORT: String(port),
    COLLAB_TEST_MEDIA_VOLUME: volumeName,
  };
  let client;
  const key = `private/integration/${suffix}.bin`;
  const expected = randomBytes(128);

  try {
    const start = dockerCompose(["up", "--detach", "--wait"], environment);
    if (start.status !== 0) throw new Error("O S3 descartável não iniciou.");
    const publishedPort = resolvePublishedPort(environment);
    const clientOptions = {
      endpoint: `http://127.0.0.1:${publishedPort}`,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: {
        accessKeyId: randomBytes(24).toString("base64url"),
        secretAccessKey: randomBytes(48).toString("base64url"),
      },
      maxAttempts: 1,
    };
    client = new S3Client(clientOptions);
    await waitForBucket(client, "a inicialização");
    await client.send(
      new PutObjectCommand({
        Bucket: "collab-media-test",
        Key: key,
        Body: expected,
        ContentType: "application/octet-stream",
      }),
    );
    const first = await client.send(
      new GetObjectCommand({ Bucket: "collab-media-test", Key: key }),
    );
    const firstBytes = await first.Body?.transformToByteArray();
    if (!firstBytes || !expected.equals(firstBytes)) {
      throw new Error("A leitura S3 não corresponde ao upload.");
    }

    client.destroy();
    const restart = dockerCompose(["restart", "s3mock-test"], environment);
    if (restart.status !== 0) throw new Error("O reinício S3 falhou.");
    client = new S3Client(clientOptions);
    await waitForBucket(client, "o reinício");
    const restored = await client.send(
      new GetObjectCommand({ Bucket: "collab-media-test", Key: key }),
    );
    const restoredBytes = await restored.Body?.transformToByteArray();
    if (!restoredBytes || !expected.equals(restoredBytes)) {
      throw new Error("O volume S3 não persistiu após o reinício.");
    }
    await client.send(
      new DeleteObjectCommand({ Bucket: "collab-media-test", Key: key }),
    );
    console.log(
      "[media:integration] Upload, leitura, remoção e persistência após reinício aprovados em S3 descartável.",
    );
  } finally {
    client?.destroy();
    const stop = dockerCompose(
      ["down", "--volumes", "--remove-orphans", "--timeout", "5"],
      environment,
      "pipe",
    );
    if (stop.status !== 0) {
      console.error(
        "[media:integration] Não foi possível confirmar a remoção do ambiente descartável.",
      );
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(
    `[media:integration] ${
      error instanceof Error ? error.message : "Falha segura no teste S3."
    }`,
  );
  process.exitCode = 1;
});
