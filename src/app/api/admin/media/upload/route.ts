import type { NextRequest } from "next/server";

import { isUuid } from "@/lib/admin/validation";
import {
  isArtistImageRole,
  MEDIA_MAX_FILE_BYTES,
  MediaOperationError,
  type MediaTarget,
} from "@/lib/media/types";
import {
  assertSameOrigin,
  assertUploadRateLimit,
  mediaErrorResponse,
  requireAdminApiSession,
} from "@/lib/server/media/http";
import { validateAndProcessMedia } from "@/lib/server/media/processing";
import {
  listAdminArtistMedia,
  listAdminProductMedia,
} from "@/lib/server/media/repository";
import { persistProcessedMedia } from "@/lib/server/media/service";

function requiredHeader(request: Request, name: string): string {
  const value = request.headers.get(name)?.trim();
  if (!value) {
    throw new MediaOperationError(
      "MISSING_UPLOAD_METADATA",
      "Os metadados do upload estão incompletos.",
    );
  }
  return value;
}

function readTarget(request: Request): MediaTarget {
  const type = requiredHeader(request, "x-media-target");
  const id = requiredHeader(request, "x-target-id");
  if (!isUuid(id)) {
    throw new MediaOperationError("INVALID_TARGET", "Destino inválido.");
  }
  if (type === "product") return { type, id };
  if (type === "artist") {
    const role = requiredHeader(request, "x-artist-image-role");
    if (!isArtistImageRole(role)) {
      throw new MediaOperationError(
        "INVALID_ROLE",
        "Função da imagem inválida.",
      );
    }
    return { type, id, role };
  }
  throw new MediaOperationError("INVALID_TARGET", "Destino inválido.");
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireAdminApiSession();
    assertUploadRateLimit(session.user.id);
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (
      !Number.isSafeInteger(contentLength) ||
      contentLength <= 0 ||
      contentLength > MEDIA_MAX_FILE_BYTES
    ) {
      throw new MediaOperationError(
        "INVALID_SIZE",
        "A imagem deve ter no máximo 12 MB.",
        413,
      );
    }
    const target = readTarget(request);
    const fileName = decodeURIComponent(requiredHeader(request, "x-file-name"));
    const altText = decodeURIComponent(requiredHeader(request, "x-alt-text"));
    const idempotencyKey = requiredHeader(request, "x-idempotency-key");
    const declaredContentType =
      requiredHeader(request, "content-type").split(";", 1)[0]?.trim() ?? "";
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength !== contentLength) {
      throw new MediaOperationError(
        "SIZE_MISMATCH",
        "O upload recebido está incompleto.",
      );
    }
    const processed = await validateAndProcessMedia({
      bytes,
      fileName,
      declaredContentType,
      target,
    });
    const result = await persistProcessedMedia({
      actorUserId: session.user.id,
      target,
      idempotencyKey,
      altText,
      isPrimary: request.headers.get("x-is-primary") === "true",
      processed,
    });
    const library = await (target.type === "product"
      ? listAdminProductMedia(target.id)
      : listAdminArtistMedia(target.id)
    ).catch(() => null);
    return Response.json(
      { ok: true, asset: result, items: library?.items },
      { status: 201 },
    );
  } catch (error) {
    return mediaErrorResponse(error);
  }
}
