import { isUuid } from "@/lib/admin/validation";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import { readMediaVariant } from "@/lib/server/media/repository";
import { getVerifiedPrivateMediaBytes } from "@/lib/server/media/storage";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/media/public/[assetId]/[variant]">,
) {
  const { assetId, variant } = await params;
  if (!isUuid(assetId)) return new Response(null, { status: 404 });
  try {
    const metadata = await readMediaVariant({
      assetId,
      kind: variant,
      access: "public",
    });
    if (!metadata) return new Response(null, { status: 404 });
    const bytes = await getVerifiedPrivateMediaBytes(
      metadata.objectKey,
      metadata.sha256,
    );
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      headers: {
        "Content-Type": metadata.contentType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control":
          resolvePublicCatalogSource(process.env) === "persisted-local"
            ? "private, no-store"
            : "public, max-age=3600, stale-while-revalidate=86400",
        ETag: `"${metadata.sha256}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
