import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";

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

const EXPECTED_ENDPOINT = "http://127.0.0.1:59000";
const EXPECTED_BUCKET = "collab-local-media";
const composeFile = path.resolve(process.cwd(), "compose.media-local.yml");
const dockerExecutable = resolveDockerExecutable();

function fail(message) {
  throw new Error(message);
}

function assertEnvironment() {
  if (
    process.env.MEDIA_STORAGE_MODE !== "local-s3" ||
    process.env.MEDIA_S3_ENDPOINT !== EXPECTED_ENDPOINT ||
    process.env.MEDIA_S3_BUCKET !== EXPECTED_BUCKET ||
    process.env.MEDIA_S3_FORCE_PATH_STYLE !== "true" ||
    !process.env.MEDIA_S3_ACCESS_KEY_ID ||
    !process.env.MEDIA_S3_SECRET_ACCESS_KEY
  ) {
    fail("A configuração do armazenamento local foi recusada.");
  }
}

function restartStorage() {
  const result = spawnSync(
    dockerExecutable,
    [
      "compose",
      "-f",
      composeFile,
      "-p",
      "collab-local-media",
      "restart",
      "s3mock-local-media",
    ],
    {
      cwd: process.cwd(),
      env: withDockerBinaryPath(process.env, dockerExecutable),
      stdio: "inherit",
    },
  );
  if (result.status !== 0) fail("O reinício do S3Mock local falhou.");
}

async function waitForBucket(client) {
  for (const delay of [0, 500, 1000, 1500, 2500, 4000, 6000, 8000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await client.send(new HeadBucketCommand({ Bucket: EXPECTED_BUCKET }));
      return;
    } catch {
      // O processo Java pode estar saudável antes do endpoint S3.
    }
  }
  fail("O bucket local não ficou disponível.");
}

async function readBytes(client, key) {
  const result = await client.send(
    new GetObjectCommand({ Bucket: EXPECTED_BUCKET, Key: key }),
  );
  return result.Body?.transformToByteArray();
}

async function main() {
  assertEnvironment();
  const client = new S3Client({
    endpoint: EXPECTED_ENDPOINT,
    region: process.env.MEDIA_S3_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.MEDIA_S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.MEDIA_S3_SECRET_ACCESS_KEY,
    },
    maxAttempts: 1,
  });
  const key = `private/health/${randomBytes(12).toString("hex")}.bin`;
  const expected = randomBytes(128);
  try {
    await waitForBucket(client);
    await client.send(
      new PutObjectCommand({
        Bucket: EXPECTED_BUCKET,
        Key: key,
        Body: expected,
        ContentType: "application/octet-stream",
      }),
    );
    const first = await readBytes(client, key);
    if (!first || !expected.equals(first)) fail("Leitura local divergente.");
    restartStorage();
    await waitForBucket(client);
    const restored = await readBytes(client, key);
    if (!restored || !expected.equals(restored)) {
      fail("O volume local não persistiu o probe após reinício.");
    }
    await client.send(
      new DeleteObjectCommand({ Bucket: EXPECTED_BUCKET, Key: key }),
    );
    try {
      await readBytes(client, key);
      fail("O probe sintético permaneceu depois da exclusão.");
    } catch (error) {
      if (error instanceof Error && error.message.includes("permaneceu")) {
        throw error;
      }
    }
    console.log(
      "[local-media:check] Escrita, leitura, reinício, persistência e exclusão aprovados; probe sintético removido.",
    );
  } finally {
    await client
      .send(new DeleteObjectCommand({ Bucket: EXPECTED_BUCKET, Key: key }))
      .catch(() => undefined);
    client.destroy();
  }
}

main().catch((error) => {
  console.error(
    `[local-media:check] ${
      error instanceof Error ? error.message : "Falha segura no storage local."
    }`,
  );
  process.exitCode = 1;
});
