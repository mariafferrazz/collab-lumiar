import type { NextRequest } from "next/server";

import { isUuid } from "@/lib/admin/validation";
import { MediaOperationError } from "@/lib/media/types";
import {
  assertSameOrigin,
  mediaErrorResponse,
  requireAdminApiSession,
} from "@/lib/server/media/http";
import {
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
    const body = (await request.json()) as {
      altText?: unknown;
      makePrimary?: unknown;
      direction?: unknown;
    };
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
    await updateProductMedia({
      assetId,
      altText,
      makePrimary: body.makePrimary === true,
      direction,
    });
    return Response.json({ ok: true });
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
