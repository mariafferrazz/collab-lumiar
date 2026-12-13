import "server-only";

import { createHash } from "node:crypto";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

import { MediaOperationError } from "@/lib/media/types";
import { getRequiredServerEnvironmentVariable } from "@/lib/server/env";

type StorageConfiguration = {
  bucket: string;
  client: S3Client;
};

function readStorageConfiguration(): StorageConfiguration {
  const mode = getRequiredServerEnvironmentVariable("MEDIA_STORAGE_MODE");
  const endpoint = getRequiredServerEnvironmentVariable("MEDIA_S3_ENDPOINT");
  const addressing = getRequiredServerEnvironmentVariable(
    "MEDIA_S3_FORCE_PATH_STYLE",
  );
  let parsedEndpoint: URL;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new MediaOperationError(
      "STORAGE_CONFIGURATION_INVALID",
      "O endpoint de mídia é inválido.",
      503,
    );
  }
  if (
    mode === "local-s3" &&
    (process.env.CATALOG_DATA_SOURCE === "persisted-railway" ||
      parsedEndpoint.protocol !== "http:" ||
      parsedEndpoint.hostname !== "127.0.0.1" ||
      parsedEndpoint.port !== "59000")
  ) {
    throw new MediaOperationError(
      "STORAGE_TARGET_REJECTED",
      "O armazenamento local foi recusado por não usar loopback.",
      503,
    );
  }
  if (
    (mode !== "local-s3" && parsedEndpoint.protocol !== "https:") ||
    parsedEndpoint.username ||
    parsedEndpoint.password ||
    parsedEndpoint.pathname !== "/" ||
    parsedEndpoint.search ||
    parsedEndpoint.hash ||
    !["true", "false"].includes(addressing)
  ) {
    throw new MediaOperationError(
      "STORAGE_TARGET_REJECTED",
      "Use a origem do armazenamento configurado e o estilo de endereço explícito. O armazenamento remoto exige HTTPS.",
      503,
    );
  }
  return {
    bucket: getRequiredServerEnvironmentVariable("MEDIA_S3_BUCKET"),
    client: new S3Client({
      endpoint,
      region: getRequiredServerEnvironmentVariable("MEDIA_S3_REGION"),
      forcePathStyle: addressing === "true",
      credentials: {
        accessKeyId: getRequiredServerEnvironmentVariable(
          "MEDIA_S3_ACCESS_KEY_ID",
        ),
        secretAccessKey: getRequiredServerEnvironmentVariable(
          "MEDIA_S3_SECRET_ACCESS_KEY",
        ),
      },
      maxAttempts: 2,
    }),
  };
}

function storage() {
  const globalStorage = globalThis as typeof globalThis & {
    collabMediaStorage?: StorageConfiguration;
  };
  globalStorage.collabMediaStorage ??= readStorageConfiguration();
  return globalStorage.collabMediaStorage;
}

export async function assertMediaStorageReady(): Promise<void> {
  const { bucket, client } = storage();
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
}

export async function putPrivateMediaObject(input: {
  key: string;
  bytes: Uint8Array;
  contentType: string;
  sha256: string;
  metadata?: Record<string, string>;
}): Promise<void> {
  const { bucket, client } = storage();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: input.key,
      Body: input.bytes,
      ContentType: input.contentType,
      CacheControl: "private, no-store",
      Metadata: { ...input.metadata, sha256: input.sha256 },
    }),
  );
}

export async function headPrivateMediaObject(key: string) {
  const { bucket, client } = storage();
  return client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), {
    abortSignal: AbortSignal.timeout(5000),
  });
}

export async function getPrivateMediaObject(
  key: string,
  options?: { range?: string; etag?: string; signal?: AbortSignal },
) {
  const { bucket, client } = storage();
  return client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      Range: options?.range,
      IfMatch: options?.etag,
    }),
    { abortSignal: options?.signal },
  );
}

export async function getVerifiedPrivateMediaBytes(
  key: string,
  expectedSha256: string,
): Promise<Uint8Array> {
  const object = await getPrivateMediaObject(key);
  const bytes = await object.Body?.transformToByteArray();
  if (!bytes) {
    throw new MediaOperationError(
      "STORAGE_OBJECT_MISSING",
      "O objeto de mídia não foi encontrado.",
      404,
    );
  }
  const observed = createHash("sha256").update(bytes).digest("hex");
  if (observed !== expectedSha256) {
    throw new MediaOperationError(
      "STORAGE_INTEGRITY_FAILED",
      "A integridade do objeto de mídia não pôde ser confirmada.",
      503,
    );
  }
  return bytes;
}

export async function removePrivateMediaObject(key: string): Promise<void> {
  const { bucket, client } = storage();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
