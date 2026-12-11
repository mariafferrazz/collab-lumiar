import assert from "node:assert/strict";
import { describe, it } from "node:test";

import sharp from "sharp";

import { MEDIA_MAX_FILE_BYTES, MediaOperationError } from "@/lib/media/types";
import {
  createCatalogJpeg,
  validateAndProcessMedia,
} from "@/lib/server/media/processing";
import { assertMediaStorageReady } from "@/lib/server/media/storage";

const productTarget = {
  type: "product" as const,
  id: "11111111-1111-4111-8111-111111111111",
};

async function fixture(format: "jpeg" | "png" | "webp") {
  const image = sharp({
    create: {
      width: 640,
      height: 480,
      channels: 4,
      background: { r: 120, g: 20, b: 40, alpha: 0.65 },
    },
  });
  return image[format]().toBuffer();
}

describe("processamento seguro de mídia", () => {
  it("recusa S3 remoto inseguro antes de enviar uma requisição", async () => {
    const original = process.env;
    process.env = {
      ...original,
      MEDIA_STORAGE_MODE: "railway-s3",
      MEDIA_S3_FORCE_PATH_STYLE: "false",
      MEDIA_S3_ENDPOINT: "http://bucket.example.invalid",
    };
    try {
      await assert.rejects(assertMediaStorageReady(), {
        code: "STORAGE_TARGET_REJECTED",
      });
    } finally {
      process.env = original;
    }
  });

  for (const format of ["jpeg", "png", "webp"] as const) {
    it(`aceita ${format}, remove metadados e gera variantes`, async () => {
      const bytes = await fixture(format);
      const contentType = format === "jpeg" ? "image/jpeg" : `image/${format}`;
      const result = await validateAndProcessMedia({
        bytes,
        fileName: `fixture.${format === "jpeg" ? "jpg" : format}`,
        declaredContentType: contentType,
        target: productTarget,
      });

      assert.equal(result.original.contentType, contentType);
      assert.deepEqual(
        result.variants.map(({ kind }) => kind),
        ["admin_thumbnail", "card", "gallery", "large"],
      );
      for (const variant of result.variants) {
        const metadata = await sharp(variant.bytes).metadata();
        assert.equal(metadata.format, "webp");
        assert.equal(metadata.exif, undefined);
        assert.ok(variant.width > 0 && variant.height > 0);
        assert.match(variant.sha256, /^[0-9a-f]{64}$/u);
      }
    });
  }

  it("preserva transparência na variante WebP", async () => {
    const bytes = await fixture("png");
    const result = await validateAndProcessMedia({
      bytes,
      fileName: "transparente.png",
      declaredContentType: "image/png",
      target: productTarget,
    });
    const metadata = await sharp(result.variants[0]?.bytes).metadata();
    assert.equal(metadata.hasAlpha, true);
  });

  it("gera a logo com transparência e uma miniatura administrativa", async () => {
    const result = await validateAndProcessMedia({
      bytes: await fixture("png"),
      fileName: "logo.png",
      declaredContentType: "image/png",
      target: { type: "artist", id: productTarget.id, role: "logo" },
    });
    assert.deepEqual(
      result.variants.map(({ kind }) => kind),
      ["admin_thumbnail", "artist_logo"],
    );
    const logo = result.variants.find(({ kind }) => kind === "artist_logo");
    assert.ok(logo);
    const metadata = await sharp(logo.bytes).metadata();
    assert.equal(metadata.hasAlpha, true);
    assert.equal(metadata.exif, undefined);
  });

  it("recusa extensão proibida mesmo quando o conteúdo é imagem", async () => {
    const bytes = await fixture("png");
    await assert.rejects(
      validateAndProcessMedia({
        bytes,
        fileName: "imagem.svg",
        declaredContentType: "image/png",
        target: productTarget,
      }),
      (error: unknown) =>
        error instanceof MediaOperationError &&
        error.code === "INVALID_EXTENSION",
    );
  });

  it("recusa MIME divergente dos magic bytes", async () => {
    const bytes = await fixture("jpeg");
    await assert.rejects(
      validateAndProcessMedia({
        bytes,
        fileName: "imagem.png",
        declaredContentType: "image/png",
        target: productTarget,
      }),
      (error: unknown) =>
        error instanceof MediaOperationError &&
        error.code === "SIGNATURE_MISMATCH",
    );
  });

  it("recusa arquivo corrompido e conteúdo SVG", async () => {
    for (const bytes of [
      new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]),
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ]) {
      await assert.rejects(
        validateAndProcessMedia({
          bytes,
          fileName: "imagem.jpg",
          declaredContentType: "image/jpeg",
          target: productTarget,
        }),
        MediaOperationError,
      );
    }
  });

  it("recusa tamanho e dimensões fora dos limites", async () => {
    await assert.rejects(
      validateAndProcessMedia({
        bytes: new Uint8Array(MEDIA_MAX_FILE_BYTES + 1),
        fileName: "grande.jpg",
        declaredContentType: "image/jpeg",
        target: productTarget,
      }),
      (error: unknown) =>
        error instanceof MediaOperationError && error.code === "INVALID_SIZE",
    );

    const tiny = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: "#fff",
      },
    })
      .png()
      .toBuffer();
    await assert.rejects(
      validateAndProcessMedia({
        bytes: tiny,
        fileName: "pequena.png",
        declaredContentType: "image/png",
        target: productTarget,
      }),
      (error: unknown) =>
        error instanceof MediaOperationError &&
        error.code === "INVALID_DIMENSIONS",
    );
  });
});

it("o JPEG comercial reaproveita a variante WebP e preserva as dimensões", async () => {
  const input = await sharp({
    create: { width: 650, height: 600, channels: 4, background: "#12345680" },
  })
    .webp()
    .toBuffer();
  const jpeg = await createCatalogJpeg(input);
  const meta = await sharp(jpeg).metadata();
  assert.equal(meta.format, "jpeg");
  assert.equal(meta.width, 650);
  assert.equal(meta.height, 600);
  assert.equal(meta.hasAlpha, false);
  assert.ok(jpeg.byteLength < 8_000_000);
});
