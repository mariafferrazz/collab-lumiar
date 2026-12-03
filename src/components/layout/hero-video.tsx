"use client";

import { usePathname } from "next/navigation";
import { Suspense, useLayoutEffect, useRef, useState } from "react";

export type HeroVideoProps = {
  src: string;
  poster?: string;
  captionsSrc?: string;
  label?: string;
  objectPosition?: string;
};

type Playback = "initial" | "playing" | "paused";

export function HeroVideo(props: HeroVideoProps) {
  return (
    <Suspense fallback={null}>
      <RouteVideo {...props} />
    </Suspense>
  );
}

function RouteVideo(props: HeroVideoProps) {
  const pathname = usePathname();

  return <VideoPlayback key={`${pathname}:${props.src}`} {...props} />;
}

function VideoPlayback({
  src,
  poster,
  captionsSrc,
  label = "Vídeo de apresentação da COLLAB",
  objectPosition = "center 38%",
}: HeroVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playback, setPlayback] = useState<Playback>("initial");
  const hasStarted = playback !== "initial";

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPageHide = () => {
      video.pause();
      video.load();
      setPlayback("initial");
    };

    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      video.pause();
    };
  }, []);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;

    if (!video.paused) {
      video.pause();
      return;
    }

    if (!hasStarted) {
      video.muted = false;
      if (video.volume === 0) video.volume = 1;
    }
    void video.play().catch(() => {});
  }

  function markPaused() {
    setPlayback((current) => (current === "initial" ? "initial" : "paused"));
  }

  let playbackLabel = "Reproduzir vídeo com áudio";
  if (hasStarted) {
    playbackLabel =
      playback === "playing" ? "Pausar vídeo" : "Reproduzir vídeo";
  }

  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: A faixa é renderizada quando o vídeo tem legendas. Vídeos sem áudio podem omiti-la. */}
      <video
        ref={videoRef}
        aria-label={label}
        className="absolute inset-0 size-full cursor-pointer bg-surface object-cover"
        style={{ objectPosition }}
        src={src}
        poster={poster}
        preload={poster ? "none" : "metadata"}
        playsInline
        controls={hasStarted}
        onPlay={() => setPlayback("playing")}
        onPause={markPaused}
        onEnded={markPaused}
      >
        {captionsSrc && (
          <track
            src={captionsSrc}
            kind="captions"
            srcLang="pt-BR"
            label="Português"
          />
        )}
      </video>
      <button
        type="button"
        onClick={togglePlayback}
        aria-label={playbackLabel}
        className={`group absolute inset-x-0 top-0 grid cursor-pointer place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-cream ${hasStarted ? "bottom-16" : "bottom-0"}`}
      >
        {!hasStarted && (
          <span
            aria-hidden="true"
            className="grid size-16 place-items-center rounded-full border border-cream/70 bg-ink/75 pl-0.5 text-2xl text-cream shadow-lg group-hover:bg-ink/90"
          >
            ▶
          </span>
        )}
      </button>
    </>
  );
}
