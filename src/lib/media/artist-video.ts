export const ARTIST_VIDEO_MAX_BYTES = 40 * 1024 * 1024;
export const ARTIST_VIDEO_MAX_SECONDS = 120;

export type ArtistVideo = { version: string; seconds: number };

export function artistVideoUrl(
  artistId: string,
  version: string,
  preview = false,
) {
  return (
    ["/media/artistas", artistId, "video", version].join("/") +
    (preview ? "?previa=1" : "")
  );
}
