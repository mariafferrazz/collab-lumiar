import { createHash } from "node:crypto";

import { isUuid } from "@/lib/admin/validation";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import { CATALOG_IMAGE_MIN_DIMENSION } from "@/lib/media/types";
import { readMediaVariant } from "@/lib/server/media/repository";
import { getVerifiedPrivateMediaBytes } from "@/lib/server/media/storage";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/media/public/[assetId]/[variant]">,
) {
  const { assetId, variant } = await params;
  if (!isUuid(assetId)) return new Response(null, { status: 404 });
  try {
    const source = resolvePublicCatalogSource(process.env);
    const catalogJpeg = variant === "catalog.jpg";
    if (catalogJpeg && source === "demo") {
      return new Response(null, { status: 404 });
    }
    const metadata = await readMediaVariant({
      assetId,
      kind: catalogJpeg ? "gallery" : variant,
      access: "public",
    });
    if (
      !metadata ||
      (catalogJpeg &&
        (metadata.width < CATALOG_IMAGE_MIN_DIMENSION ||
          metadata.height < CATALOG_IMAGE_MIN_DIMENSION))
    ) {
      return new Response(null, { status: 404 });
    }
    const storedBytes = await getVerifiedPrivateMediaBytes(
      metadata.objectKey,
      metadata.sha256,
    );
    const bytes = catalogJpeg
      ? await (await import("@/lib/server/media/processing")).createCatalogJpeg(
          storedBytes,
        )
      : storedBytes;
    if (catalogJpeg && bytes.byteLength >= 8_000_000) {
      return new Response(null, { status: 404 });
    }
    const checksum = catalogJpeg
      ? createHash("sha256").update(bytes).digest("hex")
      : metadata.sha256;
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      headers: {
        "Content-Type": catalogJpeg ? "image/jpeg" : metadata.contentType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control":
          source !== "demo"
            ? "private, no-store"
            : "public, max-age=3600, stale-while-revalidate=86400",
        ETag: `"${checksum}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
