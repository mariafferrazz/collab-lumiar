import "server-only";

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import {
  ARTIST_VIDEO_MAX_BYTES,
  ARTIST_VIDEO_MAX_SECONDS,
} from "@/lib/media/artist-video";
import { MediaOperationError } from "@/lib/media/types";

const exec = promisify(execFile);
const movInput = [
  "-protocol_whitelist",
  "file",
  "-enable_drefs",
  "0",
  "-use_absolute_path",
  "0",
  "-f",
  "mov",
];
const safeEnvironment = {
  NODE_ENV: process.env.NODE_ENV,
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
};
let busy = false;

type VideoInfo = {
  format?: { duration?: string; tags?: { major_brand?: string } };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    pix_fmt?: string;
    profile?: string;
    channels?: number;
    width?: number;
    height?: number;
    level?: number;
    color_transfer?: string;
    disposition?: { attached_pic?: number };
  }[];
};

function invalidVideo() {
  return new MediaOperationError(
    "INVALID_VIDEO",
    "Envie um MP4 válido, de até 2 minutos e resolução de até 4K. Use cores SDR.",
    422,
  );
}

async function run(
  binary: "ffmpeg" | "ffprobe",
  args: string[],
  signal: AbortSignal,
) {
  try {
    return (
      await exec(binary, args, {
        env: safeEnvironment,
        maxBuffer: 96 * 1024,
        timeout: 120_000,
        signal,
        windowsHide: true,
      })
    ).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MediaOperationError(
        "VIDEO_TOOLS_UNAVAILABLE",
        "A preparação de vídeos está indisponível.",
        503,
      );
    }
    throw invalidVideo();
  }
}

async function inspectVideo(file: string, signal: AbortSignal) {
  const raw = await run(
    "ffprobe",
    [
      "-v",
      "error",
      "-max_alloc",
      "67108864",
      ...movInput,
      "-show_entries",
      "format=duration:format_tags=major_brand:stream=codec_type,codec_name,width,height,pix_fmt,level,channels,profile,color_transfer:stream_disposition=attached_pic",
      "-of",
      "json",
      file,
    ],
    signal,
  );
  const info = JSON.parse(raw) as VideoInfo;
  const pictures =
    info.streams?.filter(({ codec_type }) => codec_type === "video") ?? [];
  const video = pictures[0];
  const duration = Number(info.format?.duration);
  if (
    !video ||
    pictures.length !== 1 ||
    video.disposition?.attached_pic ||
    !video.width ||
    !video.height ||
    Math.max(video.width, video.height) > 4096 ||
    video.width * video.height > 4096 * 2160 ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > ARTIST_VIDEO_MAX_SECONDS ||
    info.format?.tags?.major_brand === "qt  " ||
    ["smpte2084", "arib-std-b67"].includes(video.color_transfer ?? "")
  )
    throw invalidVideo();
  return {
    video,
    duration,
    audio: info.streams?.find(({ codec_type }) => codec_type === "audio"),
  };
}

export async function prepareArtistVideo(
  request: Request,
  saveVideo: (video: {
    bytes: Uint8Array;
    sourceSha256: string;
    sha256: string;
    seconds: number;
  }) => Promise<ArtistVideoResult>,
) {
  if (busy) {
    throw new MediaOperationError(
      "VIDEO_BUSY",
      "Outro vídeo está sendo preparado. Tente novamente em instantes.",
      429,
    );
  }
  if (
    request.headers.get("content-type")?.split(";", 1)[0] !== "video/mp4" ||
    !request.headers.get("x-file-name")?.toLowerCase().endsWith(".mp4")
  ) {
    throw new MediaOperationError(
      "INVALID_VIDEO_TYPE",
      "Selecione um arquivo MP4.",
      415,
    );
  }
  const length = Number(request.headers.get("content-length"));
  if (
    !request.body ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > ARTIST_VIDEO_MAX_BYTES
  ) {
    throw new MediaOperationError(
      "INVALID_VIDEO_SIZE",
      "O vídeo deve ter até 40 MB.",
      413,
    );
  }
  busy = true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "collab-video-"));
    const input = join(directory, "input.mp4");
    const output = join(directory, "web.mp4");
    const sourceHash = createHash("sha256");
    let received = 0;
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(180_000),
    ]);
    await pipeline(
      Readable.fromWeb(request.body as NodeReadableStream<Uint8Array>),
      async function* (source) {
        for await (const chunk of source) {
          received += chunk.length;
          if (received > ARTIST_VIDEO_MAX_BYTES) {
            throw new MediaOperationError(
              "INVALID_VIDEO_SIZE",
              "O vídeo deve ter até 40 MB.",
              413,
            );
          }
          sourceHash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(input, { flags: "wx", mode: 0o600 }),
      { signal },
    );
    if (received < 16 || (length > 0 && length !== received))
      throw invalidVideo();
    const file = await open(input);
    try {
      const signature = Buffer.alloc(12);
      await file.read(signature, 0, signature.length, 0);
      if (signature.toString("ascii", 4, 8) !== "ftyp") throw invalidVideo();
    } finally {
      await file.close();
    }

    const { video, audio, duration } = await inspectVideo(input, signal);
    const canCopyVideo =
      video.codec_name === "h264" &&
      video.pix_fmt === "yuv420p" &&
      (video.level ?? 99) <= 41 &&
      Math.max(video.width ?? 0, video.height ?? 0) <= 1920 &&
      Math.min(video.width ?? 0, video.height ?? 0) <= 1080;
    const canCopyAudio =
      !audio ||
      (audio.codec_name === "aac" &&
        audio.profile === "LC" &&
        (audio.channels ?? 0) <= 2);
    const inputArgs = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-xerror",
      "-threads",
      "2",
      "-max_alloc",
      "67108864",
      ...movInput,
      "-i",
      input,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
    ];
    if (canCopyVideo)
      await run("ffmpeg", [...inputArgs, "-f", "null", "-"], signal);
    await run(
      "ffmpeg",
      [
        ...inputArgs,
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        ...(canCopyVideo
          ? ["-c:v", "copy"]
          : [
              "-c:v",
              "libx264",
              "-preset",
              "veryfast",
              "-threads",
              "2",
              "-filter_threads",
              "2",
              "-crf",
              "19",
              "-maxrate",
              "2400k",
              "-bufsize",
              "4800k",
              "-vf",
              "scale=w='if(gte(iw,ih),min(iw,1920),min(iw,1080))':h='if(gte(iw,ih),min(ih,1080),min(ih,1920))':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
              "-fpsmax",
              "30",
            ]),
        ...(canCopyAudio
          ? ["-c:a", "copy"]
          : ["-c:a", "aac", "-ac", "2", "-b:a", "160k"]),
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        output,
      ],
      signal,
    );
    const result = await stat(output);
    if (result.size <= 0 || result.size > ARTIST_VIDEO_MAX_BYTES) {
      throw new MediaOperationError(
        "INVALID_VIDEO_SIZE",
        "O vídeo preparado excede 40 MB. Envie um arquivo menor.",
        413,
      );
    }
    const bytes = await readFile(output);
    return await saveVideo({
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sourceSha256: sourceHash.digest("hex"),
      seconds: duration,
    });
  } finally {
    if (directory)
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    busy = false;
  }
}

type ArtistVideoResult = { version: string; seconds: number };
