"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  ARTIST_VIDEO_MAX_BYTES,
  type ArtistVideo,
  artistVideoUrl,
} from "@/lib/media/artist-video";

type Message = { text: string; error?: boolean };
type Receipt = { ok: boolean; video?: ArtistVideo | null; message?: string };

function upload(
  url: string,
  file: File,
  version: string | undefined,
  onProgress: (progress: number) => void,
): Promise<ArtistVideo> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.timeout = 210_000;
    request.responseType = "json";
    request.setRequestHeader("Content-Type", "video/mp4");
    request.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    request.setRequestHeader("X-Video-Version", version ?? "none");
    request.setRequestHeader("X-Idempotency-Key", crypto.randomUUID());
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.upload.onload = () => onProgress(100);
    request.onload = () => {
      const receipt = request.response as Receipt | null;
      if (request.status === 201 && receipt?.ok && receipt.video)
        resolve(receipt.video);
      else
        reject(
          new Error(
            receipt?.message ??
              "Não foi possível enviar o vídeo. Tente novamente.",
          ),
        );
    };
    request.onerror = () =>
      reject(new Error("A conexão caiu durante o envio do vídeo."));
    request.ontimeout = () =>
      reject(
        new Error(
          "O envio demorou demais. Atualize a página antes de tentar novamente.",
        ),
      );
    request.send(file);
  });
}

export function ArtistVideoManager({
  artistId,
  initialVideo,
  storageAvailable,
  originalAvailable,
}: {
  artistId: string;
  initialVideo: ArtistVideo | null;
  storageAvailable: boolean;
  originalAvailable: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [video, setVideo] = useState(initialVideo);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [fileName, setFileName] = useState("");
  const [message, setMessage] = useState<Message>();
  const endpoint = ["/api/admin/artistas", artistId, "video"].join("/");

  async function send(file: File) {
    if (inFlight.current) return;
    if (
      !/\.mp4$/iu.test(file.name) ||
      (file.type && file.type !== "video/mp4")
    ) {
      setMessage({ text: "Selecione um arquivo MP4.", error: true });
      return;
    }
    if (!file.size || file.size > ARTIST_VIDEO_MAX_BYTES) {
      setMessage({ text: "O vídeo deve ter até 40 MB.", error: true });
      return;
    }
    if (video && !window.confirm("Substituir o vídeo deste artista?")) return;
    inFlight.current = true;
    setBusy(true);
    setMessage(undefined);
    setFileName(file.name);
    setProgress(0);
    try {
      const saved = await upload(endpoint, file, video?.version, setProgress);
      setVideo(saved);
      setMessage({ text: video ? "Vídeo substituído." : "Vídeo enviado." });
      router.refresh();
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      inFlight.current = false;
      setBusy(false);
      setProgress(undefined);
    }
  }

  async function remove() {
    if (
      !video ||
      inFlight.current ||
      !window.confirm("Remover o vídeo deste artista?")
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(endpoint, {
        method: "DELETE",
        headers: { "X-Video-Version": video.version },
      });
      const receipt = (await response.json()) as Receipt;
      if (!response.ok || !receipt.ok)
        throw new Error(receipt.message ?? "Não foi possível remover o vídeo.");
      setVideo(null);
      setMessage({ text: "Vídeo removido." });
      router.refresh();
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 grid gap-4">
      {video ? (
        // biome-ignore lint/a11y/useMediaCaption: Prévia administrativa de um arquivo enviado como está.
        <video
          aria-label="Prévia do vídeo do artista"
          className="max-h-80 w-full max-w-lg rounded-xl bg-ink"
          controls
          key={video.version}
          playsInline
          preload="metadata"
          src={artistVideoUrl(artistId, video.version, true)}
        />
      ) : (
        <p className="text-sm text-muted">
          {originalAvailable
            ? "O perfil utiliza o vídeo original de Elisa."
            : "Sem vídeo. O perfil usa a fotografia."}
        </p>
      )}
      <input
        accept="video/mp4,.mp4"
        disabled={busy || !storageAvailable}
        hidden
        ref={input}
        type="file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void send(file);
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="button-primary disabled:opacity-50"
          disabled={busy || !storageAvailable}
          onClick={() => input.current?.click()}
          type="button"
        >
          {video ? "Substituir vídeo" : "Enviar vídeo"}
        </button>
        {video && (
          <button
            className="button-secondary disabled:opacity-50"
            disabled={busy}
            onClick={() => void remove()}
            type="button"
          >
            Remover vídeo
          </button>
        )}
        <p className="text-sm text-muted">MP4 · até 40 MB · até 2 minutos</p>
      </div>
      {!storageAvailable && (
        <p role="status" className="text-sm text-muted">
          O armazenamento de vídeos está indisponível agora.
        </p>
      )}
      {progress !== undefined && (
        <div className="grid max-w-lg gap-2 text-sm" role="status">
          <p className="break-all">
            {fileName} ·{" "}
            {progress < 100
              ? `Enviando ${progress}%`
              : "Preparando para reprodução…"}
          </p>
          <progress
            aria-label="Progresso do envio"
            className="w-full accent-brand"
            max={100}
            value={progress}
          />
        </div>
      )}
      {message && (
        <p
          className={
            message.error ? "text-sm text-error" : "text-sm text-success"
          }
          role={message.error ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
