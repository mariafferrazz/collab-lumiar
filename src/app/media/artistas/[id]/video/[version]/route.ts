import { isUuid } from "@/lib/admin/validation";
import { readRange } from "@/lib/media/byte-range";
import { persistedDatabase } from "@/lib/server/catalog";
import {
  artistVideoKey,
  canReadArtistVideo,
  readArtistVideo,
} from "@/lib/server/media/artist-video";
import {
  mediaErrorResponse,
  requireAdminApiSession,
} from "@/lib/server/media/http";
import { getPrivateMediaObject } from "@/lib/server/media/storage";

type Context = RouteContext<"/media/artistas/[id]/video/[version]">;
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

async function serve(request: Request, context: Context) {
  const { id, version } = await context.params;
  const unavailable = () =>
    new Response(null, { status: 404, headers: privateHeaders });
  if (!isUuid(id) || !isUuid(version)) return unavailable();
  const preview = new URL(request.url).searchParams.get("previa") === "1";
  if (preview) {
    try {
      await requireAdminApiSession();
    } catch (error) {
      const response = mediaErrorResponse(error);
      return new Response(null, {
        status: response.status,
        headers: privateHeaders,
      });
    }
  }
  try {
    if (!(await canReadArtistVideo(await persistedDatabase(), id, preview)))
      return unavailable();
    const video = await readArtistVideo(id);
    if (!video || video.version !== version) return unavailable();
    const headers = new Headers({
      ...privateHeaders,
      "Accept-Ranges": "bytes",
      "Content-Type": "video/mp4",
    });
    const requested = request.headers.get("range");
    const range = requested ? readRange(requested, video.size) : null;
    if (requested && !range) {
      headers.set("Content-Range", `bytes */${video.size}`);
      return new Response(null, { status: 416, headers });
    }
    const length = range ? range.end - range.start + 1 : video.size;
    const rangeValue = range
      ? ["bytes=", range.start, "-", range.end].join("")
      : undefined;
    if (range)
      headers.set(
        "Content-Range",
        ["bytes ", range.start, "-", range.end, "/", video.size].join(""),
      );
    headers.set("Content-Length", String(length));
    const status = range ? 206 : 200;
    if (request.method === "HEAD")
      return new Response(null, { status, headers });
    const object = await getPrivateMediaObject(artistVideoKey(id), {
      range: rangeValue,
      etag: video.etag,
      signal: request.signal,
    });
    if (
      !object.Body ||
      object.ContentLength !== length ||
      object.Metadata?.version !== version
    )
      return unavailable();
    return new Response(object.Body.transformToWebStream(), {
      status,
      headers,
    });
  } catch {
    return unavailable();
  }
}

export async function GET(request: Request, context: Context) {
  return serve(request, context);
}
export async function HEAD(request: Request, context: Context) {
  return serve(request, context);
}
