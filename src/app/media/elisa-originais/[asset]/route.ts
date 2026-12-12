import { openAsBlob } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";

import { artists } from "@/db/schema/artists";
import { ELISA_ORIGINALS, ELISA_QUADROS_ID } from "@/lib/media/elisa-originals";
import { persistedDatabase } from "@/lib/server/catalog";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function readRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start >= size ||
    end < start
  ) {
    return null;
  }
  return { start, end: Math.min(end, size - 1) };
}

export async function GET(
  request: Request,
  { params }: RouteContext<"/media/elisa-originais/[asset]">,
) {
  const { asset } = await params;
  if (!Object.hasOwn(ELISA_ORIGINALS, asset)) {
    return new Response(null, { status: 404, headers: privateHeaders });
  }
  const original = ELISA_ORIGINALS[asset as keyof typeof ELISA_ORIGINALS];

  try {
    const database = await persistedDatabase();
    const [artist] = await database
      .select({ id: artists.id })
      .from(artists)
      .where(and(eq(artists.id, ELISA_QUADROS_ID), eq(artists.isActive, true)))
      .limit(1);
    if (!artist) {
      return new Response(null, { status: 404, headers: privateHeaders });
    }

    const blob = await openAsBlob(
      join(
        process.cwd(),
        "src/lib/server/media/originals/elisa-quadros",
        original.file,
      ),
      { type: original.contentType },
    );
    const headers = new Headers({
      ...privateHeaders,
      "Accept-Ranges": "bytes",
      "Content-Type": original.contentType,
    });
    const rangeHeader = request.headers.get("range");
    if (!rangeHeader) {
      headers.set("Content-Length", String(blob.size));
      return new Response(blob, { headers });
    }

    const range = readRange(rangeHeader, blob.size);
    if (!range) {
      headers.set("Content-Range", `bytes */${blob.size}`);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = range;
    headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(blob.slice(start, end + 1), { status: 206, headers });
  } catch {
    return new Response(null, { status: 404, headers: privateHeaders });
  }
}
