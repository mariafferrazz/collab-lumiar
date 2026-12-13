import "server-only";

import { and, eq } from "drizzle-orm";
import { artists } from "@/db/schema/artists";
import type { AdminDatabase } from "@/lib/admin/catalog-repository";
import { isUuid } from "@/lib/admin/validation";
import {
  ARTIST_VIDEO_MAX_BYTES,
  ARTIST_VIDEO_MAX_SECONDS,
  type ArtistVideo,
} from "@/lib/media/artist-video";
import { MediaOperationError } from "@/lib/media/types";
import {
  headPrivateMediaObject,
  putPrivateMediaObject,
  removePrivateMediaObject,
} from "@/lib/server/media/storage";

export function artistVideoKey(id: string) {
  return ["private", "artist", id, "presentation.mp4"].join("/");
}

export async function readArtistVideo(artistId: string) {
  const object = await headPrivateMediaObject(artistVideoKey(artistId)).catch(
    (error: unknown) => {
      if (
        (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
          ?.httpStatusCode === 404
      )
        return null;
      throw error;
    },
  );
  if (!object) return null;
  const {
    version,
    seconds: duration,
    "source-sha256": sourceSha256,
    sha256,
  } = object.Metadata ?? {};
  const seconds = Number(duration);
  if (
    !version ||
    !isUuid(version) ||
    !object.ETag ||
    object.ContentType !== "video/mp4" ||
    !object.ContentLength ||
    object.ContentLength > ARTIST_VIDEO_MAX_BYTES ||
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    seconds > ARTIST_VIDEO_MAX_SECONDS ||
    !sourceSha256 ||
    !/^[a-f0-9]{64}$/u.test(sourceSha256) ||
    !sha256 ||
    !/^[a-f0-9]{64}$/u.test(sha256)
  ) {
    throw new MediaOperationError(
      "INVALID_STORED_VIDEO",
      "O vídeo salvo está indisponível.",
      503,
    );
  }
  return {
    version,
    seconds,
    sourceSha256,
    size: object.ContentLength,
    etag: object.ETag,
  };
}

function staleVideo() {
  return new MediaOperationError(
    "VIDEO_CHANGED",
    "O vídeo deste artista mudou. Atualize a página e tente novamente.",
    409,
  );
}

async function editArtistVideo<T>(
  database: AdminDatabase,
  artistId: string,
  edit: () => Promise<T>,
) {
  return database.transaction(async (tx) => {
    const [artist] = await tx
      .select({ id: artists.id })
      .from(artists)
      .where(eq(artists.id, artistId))
      .for("update");
    if (!artist)
      throw new MediaOperationError(
        "ARTIST_NOT_FOUND",
        "Artista não encontrado.",
        404,
      );
    return edit();
  });
}

export async function saveArtistVideo(
  database: AdminDatabase,
  input: {
    artistId: string;
    version: string;
    expected: string | null;
    bytes: Uint8Array;
    sha256: string;
    sourceSha256: string;
    seconds: number;
  },
): Promise<ArtistVideo> {
  return editArtistVideo(database, input.artistId, async () => {
    const current = await readArtistVideo(input.artistId);
    if (current?.version === input.version) {
      if (current.sourceSha256 !== input.sourceSha256) throw staleVideo();
      return { version: current.version, seconds: current.seconds };
    }
    if ((current?.version ?? null) !== input.expected) throw staleVideo();
    await putPrivateMediaObject({
      key: artistVideoKey(input.artistId),
      bytes: input.bytes,
      contentType: "video/mp4",
      sha256: input.sha256,
      metadata: {
        version: input.version,
        seconds: String(input.seconds),
        "source-sha256": input.sourceSha256,
      },
    });
    return { version: input.version, seconds: input.seconds };
  });
}

export async function deleteArtistVideo(
  database: AdminDatabase,
  id: string,
  expected: string,
) {
  await editArtistVideo(database, id, async () => {
    const current = await readArtistVideo(id);
    if (!current) return;
    if (current.version !== expected) throw staleVideo();
    await removePrivateMediaObject(artistVideoKey(id));
  });
}

export async function canReadArtistVideo(
  database: AdminDatabase,
  id: string,
  preview: boolean,
) {
  const [artist] = await database
    .select({ id: artists.id })
    .from(artists)
    .where(
      and(eq(artists.id, id), preview ? undefined : eq(artists.isActive, true)),
    )
    .limit(1);
  return Boolean(artist);
}
