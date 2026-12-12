import type { NextRequest } from "next/server";

import { isUuid } from "@/lib/admin/validation";
import {
  MEDIA_MAX_PRODUCT_IMAGES,
  MediaOperationError,
} from "@/lib/media/types";
import {
  assertSameOrigin,
  mediaErrorResponse,
  requireAdminApiSession,
} from "@/lib/server/media/http";
import {
  setProductMediaAssociation,
  unlinkMediaAsset,
  updateProductMedia,
} from "@/lib/server/media/repository";

function assertAssetId(assetId: string) {
  if (!isUuid(assetId)) {
    throw new MediaOperationError("INVALID_ASSET", "Imagem inválida.");
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: RouteContext<"/api/admin/media/[assetId]">,
) {
  try {
    assertSameOrigin(request);
    await requireAdminApiSession();
    const { assetId } = await params;
    assertAssetId(assetId);
    const body = (await request.json().catch(() => null)) as {
      altText?: unknown;
      makePrimary?: unknown;
      direction?: unknown;
      association?: unknown;
      productId?: unknown;
      additionalAssetIds?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new MediaOperationError(
        "INVALID_MEDIA_ACTION",
        "Operação de mídia inválida.",
      );
    }
    if (body.association !== undefined) {
      if (
        (body.association !== "attach" && body.association !== "detach") ||
        typeof body.productId !== "string" ||
        !isUuid(body.productId)
      ) {
        throw new MediaOperationError(
          "INVALID_TARGET",
          "Vínculo de mídia inválido.",
        );
      }
      const additional = body.additionalAssetIds ?? [];
      if (
        !Array.isArray(additional) ||
        additional.length >= MEDIA_MAX_PRODUCT_IMAGES ||
        (body.association === "detach" && additional.length > 0) ||
        !additional.every(
          (id): id is string => typeof id === "string" && isUuid(id),
        )
      ) {
        throw new MediaOperationError(
          "INVALID_SELECTION",
          "Seleção de fotos inválida.",
        );
      }
      const { items } = await setProductMediaAssociation({
        assetId,
        productId: body.productId,
        linked: body.association === "attach",
        additionalAssetIds: additional,
      });
      return Response.json({ ok: true, items });
    }
    const altText =
      typeof body.altText === "string"
        ? body.altText.trim().replace(/\s+/gu, " ")
        : undefined;
    if (altText !== undefined && (!altText || altText.length > 300)) {
      throw new MediaOperationError(
        "INVALID_ALT_TEXT",
        "O texto alternativo é inválido.",
      );
    }
    const direction =
      body.direction === "up" || body.direction === "down"
        ? body.direction
        : undefined;
    const { items } = await updateProductMedia({
      assetId,
      altText,
      makePrimary: body.makePrimary === true,
      direction,
    });
    return Response.json({ ok: true, items });
  } catch (error) {
    return mediaErrorResponse(error);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: RouteContext<"/api/admin/media/[assetId]">,
) {
  try {
    assertSameOrigin(request);
    await requireAdminApiSession();
    const { assetId } = await params;
    assertAssetId(assetId);
    await unlinkMediaAsset(assetId);
    return Response.json({ ok: true });
  } catch (error) {
    return mediaErrorResponse(error);
  }
}
