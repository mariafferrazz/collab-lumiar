import { isUuid } from "@/lib/admin/validation";
import {
  mediaErrorResponse,
  requireAdminApiSession,
} from "@/lib/server/media/http";
import { readMediaVariant } from "@/lib/server/media/repository";
import { getVerifiedPrivateMediaBytes } from "@/lib/server/media/storage";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/media/admin/[assetId]/[variant]">,
) {
  try {
    await requireAdminApiSession();
    const { assetId, variant } = await params;
    if (!isUuid(assetId)) return new Response(null, { status: 404 });
    const metadata = await readMediaVariant({
      assetId,
      kind: variant,
      access: "admin",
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
        "Cache-Control": "private, no-store",
        ETag: `"${metadata.sha256}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return mediaErrorResponse(error);
  }
}
