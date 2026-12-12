import "server-only";

import { randomUUID } from "node:crypto";

import { isUuid } from "@/lib/admin/validation";
import type { ProcessedMediaUpload } from "@/lib/media/types";
import { MediaOperationError, type MediaTarget } from "@/lib/media/types";
import {
  assertMediaTarget,
  finalizeMediaAsset,
  findIdempotentAsset,
  markMediaFailed,
  reserveMediaAsset,
} from "@/lib/server/media/repository";
import {
  putPrivateMediaObject,
  removePrivateMediaObject,
} from "@/lib/server/media/storage";

function normalizedAltText(value: string): string {
  const normalized = value.trim().replace(/\s+/gu, " ");
  if (!normalized || normalized.length > 300) {
    throw new MediaOperationError(
      "INVALID_ALT_TEXT",
      "O texto alternativo deve ter entre 1 e 300 caracteres.",
    );
  }
  return normalized;
}

function assertInput(input: { target: MediaTarget; idempotencyKey: string }) {
  if (!isUuid(input.target.id)) {
    throw new MediaOperationError("INVALID_TARGET", "Destino inválido.");
  }
  if (!/^[A-Za-z0-9_-]{16,100}$/u.test(input.idempotencyKey)) {
    throw new MediaOperationError(
      "INVALID_IDEMPOTENCY_KEY",
      "A chave de idempotência é inválida.",
    );
  }
}

export async function persistProcessedMedia(input: {
  actorUserId: string;
  target: MediaTarget;
  idempotencyKey: string;
  altText: string;
  isPrimary: boolean;
  processed: ProcessedMediaUpload;
  productImageId?: string;
}) {
  assertInput(input);
  if (
    input.productImageId !== undefined &&
    (input.target.type !== "product" || !isUuid(input.productImageId))
  ) {
    throw new MediaOperationError(
      "INVALID_TARGET",
      "Identificador de imagem inválido.",
    );
  }
  const altText = normalizedAltText(input.altText);
  const existing = await findIdempotentAsset(
    input.actorUserId,
    input.idempotencyKey,
  );
  if (existing) return existing;
  const projectedBytes =
    input.processed.original.bytes.byteLength +
    input.processed.variants.reduce(
      (total, variant) => total + variant.bytes.byteLength,
      0,
    );
  await assertMediaTarget(input.target, projectedBytes);

  const assetId = randomUUID();
  const targetPrefix = `${input.target.type}/${input.target.id}/${assetId}`;
  const originalKey = `private/${targetPrefix}/original`;
  const variantRows = input.processed.variants.map((variant) => ({
    kind: variant.kind,
    objectKey: `private/${targetPrefix}/${variant.kind}.webp`,
    contentType: variant.contentType,
    sizeBytes: variant.bytes.byteLength,
    width: variant.width,
    height: variant.height,
    sha256: variant.sha256,
  }));

  await reserveMediaAsset({
    id: assetId,
    target: input.target,
    actorUserId: input.actorUserId,
    idempotencyKey: input.idempotencyKey,
    originalKey,
    contentType: input.processed.original.contentType,
    sizeBytes: input.processed.original.bytes.byteLength,
    width: input.processed.original.width,
    height: input.processed.original.height,
    sha256: input.processed.original.sha256,
  });

  const uploadedKeys: string[] = [];
  try {
    await putPrivateMediaObject({
      key: originalKey,
      bytes: input.processed.original.bytes,
      contentType: input.processed.original.contentType,
      sha256: input.processed.original.sha256,
    });
    uploadedKeys.push(originalKey);
    for (const [index, variant] of input.processed.variants.entries()) {
      const row = variantRows[index];
      if (!row) continue;
      await putPrivateMediaObject({
        key: row.objectKey,
        bytes: variant.bytes,
        contentType: variant.contentType,
        sha256: variant.sha256,
      });
      uploadedKeys.push(row.objectKey);
    }
  } catch (error) {
    await markMediaFailed(assetId, "STORAGE_UPLOAD_FAILED").catch(
      () => undefined,
    );
    await Promise.allSettled(uploadedKeys.map(removePrivateMediaObject));
    throw new MediaOperationError(
      "STORAGE_UPLOAD_FAILED",
      "O upload falhou sem publicar uma imagem incompleta.",
      503,
      { cause: error },
    );
  }

  return finalizeMediaAsset({
    assetId,
    target: input.target,
    altText,
    isPrimary: input.isPrimary,
    productImageId: input.productImageId,
    variantRows,
  });
}
