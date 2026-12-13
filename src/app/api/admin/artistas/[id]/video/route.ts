import { revalidatePath } from "next/cache";
import { isUuid } from "@/lib/admin/validation";
import { MediaOperationError } from "@/lib/media/types";
import { persistedDatabase } from "@/lib/server/catalog";
import {
  canReadArtistVideo,
  deleteArtistVideo,
  saveArtistVideo,
} from "@/lib/server/media/artist-video";
import {
  assertSameOrigin,
  assertUploadRateLimit,
  mediaErrorResponse,
  requireAdminApiSession,
} from "@/lib/server/media/http";
import { prepareArtistVideo } from "@/lib/server/media/video-processing";

const responseHeaders = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
};

function videoMetadata(request: Request, id: string) {
  const expected = request.headers.get("x-video-version");
  if (!isUuid(id) || !expected || (expected !== "none" && !isUuid(expected))) {
    throw new MediaOperationError(
      "INVALID_VIDEO_TARGET",
      "Artista ou versão do vídeo inválidos.",
      400,
    );
  }
  return expected === "none" ? null : expected;
}

function refreshArtistVideo(id: string) {
  revalidatePath(["/artistas", id].join("/"));
  revalidatePath(["/admin/artistas", id].join("/"));
}

function videoError(error: unknown) {
  const response = mediaErrorResponse(error);
  for (const [key, value] of Object.entries(responseHeaders))
    response.headers.set(key, value);
  return response;
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/admin/artistas/[id]/video">,
) {
  try {
    assertSameOrigin(request);
    const session = await requireAdminApiSession();
    assertUploadRateLimit(session.user.id);
    const { id } = await params;
    const expected = videoMetadata(request, id);
    const version = request.headers.get("x-idempotency-key");
    if (!version || !isUuid(version)) {
      throw new MediaOperationError(
        "INVALID_VIDEO_REQUEST",
        "Identificador de upload de vídeo inválido.",
        400,
      );
    }
    const db = await persistedDatabase();
    if (!(await canReadArtistVideo(db, id, true))) {
      throw new MediaOperationError(
        "ARTIST_NOT_FOUND",
        "Artista não encontrado.",
        404,
      );
    }
    const video = await prepareArtistVideo(request, (processed) =>
      saveArtistVideo(db, { artistId: id, version, expected, ...processed }),
    );
    refreshArtistVideo(id);
    return Response.json(
      { ok: true, video },
      { status: 201, headers: responseHeaders },
    );
  } catch (error) {
    return videoError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: RouteContext<"/api/admin/artistas/[id]/video">,
) {
  try {
    assertSameOrigin(request);
    await requireAdminApiSession();
    const { id } = await params;
    const expected = videoMetadata(request, id);
    if (!expected)
      throw new MediaOperationError(
        "INVALID_VIDEO_TARGET",
        "Informe o vídeo a remover.",
        400,
      );
    await deleteArtistVideo(await persistedDatabase(), id, expected);
    refreshArtistVideo(id);
    return Response.json(
      { ok: true, video: null },
      { headers: responseHeaders },
    );
  } catch (error) {
    return videoError(error);
  }
}
