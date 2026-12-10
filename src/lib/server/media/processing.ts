import "server-only";

import { createHash } from "node:crypto";
import path from "node:path";

import sharp, { type Metadata } from "sharp";

import type { MediaVariantKind } from "@/db/schema/enums";
import {
  MEDIA_MAX_FILE_BYTES,
  MEDIA_MAX_INPUT_PIXELS,
  MediaOperationError,
  type MediaTarget,
  type ProcessedMediaUpload,
  type ProcessedMediaVariant,
} from "@/lib/media/types";

const ACCEPTED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const ACCEPTED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const MAX_DIMENSION = 12_000;
const MIN_DIMENSION = 64;

const VARIANT_SPECS: Record<
  Exclude<MediaVariantKind, "artist_profile" | "presentation">,
  { width: number; height: number; quality: number }
> = {
  admin_thumbnail: { width: 320, height: 320, quality: 78 },
  card: { width: 800, height: 1000, quality: 82 },
  gallery: { width: 1400, height: 1750, quality: 84 },
  large: { width: 2200, height: 2750, quality: 86 },
};

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function detectedContentType(
  bytes: Uint8Array,
): "image/jpeg" | "image/png" | "image/webp" | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
      (value, index) => bytes[index] === value,
    )
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function targetVariantKinds(target: MediaTarget): MediaVariantKind[] {
  if (target.type === "product") {
    return ["admin_thumbnail", "card", "gallery", "large"];
  }
  return [
    "admin_thumbnail",
    target.role === "profile" ? "artist_profile" : "presentation",
  ];
}

function variantSpec(kind: MediaVariantKind) {
  if (kind === "artist_profile") {
    return { width: 1000, height: 1000, quality: 84 };
  }
  if (kind === "presentation") {
    return { width: 1800, height: 1200, quality: 85 };
  }
  return VARIANT_SPECS[kind];
}

async function createVariant(
  bytes: Uint8Array,
  kind: MediaVariantKind,
): Promise<ProcessedMediaVariant> {
  const spec = variantSpec(kind);
  const { data, info } = await sharp(bytes, {
    failOn: "error",
    limitInputPixels: MEDIA_MAX_INPUT_PIXELS,
    animated: false,
  })
    .rotate()
    .resize({
      width: spec.width,
      height: spec.height,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: spec.quality, effort: 4, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });

  return {
    kind,
    bytes: data,
    contentType: "image/webp",
    width: info.width,
    height: info.height,
    sha256: sha256(data),
  };
}

let activeProcessors = 0;
const processorQueue: Array<() => void> = [];

async function withProcessingSlot<T>(operation: () => Promise<T>): Promise<T> {
  if (activeProcessors >= 2) {
    await new Promise<void>((resolve) => processorQueue.push(resolve));
  }
  activeProcessors += 1;
  try {
    return await operation();
  } finally {
    activeProcessors -= 1;
    processorQueue.shift()?.();
  }
}

export async function createCatalogJpeg(bytes: Uint8Array) {
  return withProcessingSlot(() =>
    sharp(bytes, { failOn: "error", limitInputPixels: MEDIA_MAX_INPUT_PIXELS })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 86 })
      .toBuffer(),
  );
}

export async function validateAndProcessMedia(input: {
  bytes: Uint8Array;
  fileName: string;
  declaredContentType: string;
  target: MediaTarget;
}): Promise<ProcessedMediaUpload> {
  return withProcessingSlot(async () => {
    if (
      input.bytes.byteLength === 0 ||
      input.bytes.byteLength > MEDIA_MAX_FILE_BYTES
    ) {
      throw new MediaOperationError(
        "INVALID_SIZE",
        "A imagem deve ter no máximo 12 MB.",
        413,
      );
    }
    const extension = path.extname(input.fileName).toLowerCase();
    if (!ACCEPTED_EXTENSIONS.has(extension)) {
      throw new MediaOperationError(
        "INVALID_EXTENSION",
        "Use somente JPEG, PNG ou WebP.",
      );
    }
    if (!ACCEPTED_CONTENT_TYPES.has(input.declaredContentType)) {
      throw new MediaOperationError(
        "INVALID_CONTENT_TYPE",
        "O tipo de arquivo informado não é aceito.",
      );
    }
    const contentType = detectedContentType(input.bytes);
    if (!contentType || contentType !== input.declaredContentType) {
      throw new MediaOperationError(
        "SIGNATURE_MISMATCH",
        "A assinatura real do arquivo não corresponde ao tipo informado.",
      );
    }

    let metadata: Metadata;
    try {
      metadata = await sharp(input.bytes, {
        failOn: "error",
        limitInputPixels: MEDIA_MAX_INPUT_PIXELS,
        animated: false,
      }).metadata();
    } catch (error) {
      throw new MediaOperationError(
        "DECODE_FAILED",
        "A imagem está corrompida ou não pôde ser decodificada.",
        400,
        { cause: error },
      );
    }
    if (
      (metadata.pages && metadata.pages > 1) ||
      !metadata.width ||
      !metadata.height ||
      metadata.width < MIN_DIMENSION ||
      metadata.height < MIN_DIMENSION ||
      metadata.width > MAX_DIMENSION ||
      metadata.height > MAX_DIMENSION
    ) {
      throw new MediaOperationError(
        "INVALID_DIMENSIONS",
        "A imagem deve ser estática e ter dimensões entre 64 e 12000 pixels.",
      );
    }

    const variants = await Promise.all(
      targetVariantKinds(input.target).map((kind) =>
        createVariant(input.bytes, kind),
      ),
    );
    return {
      original: {
        bytes: input.bytes,
        contentType,
        width: metadata.width,
        height: metadata.height,
        sha256: sha256(input.bytes),
      },
      variants,
    };
  });
}
