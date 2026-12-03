"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const publication = "https://www.instagram.com/p/DULslyiDmRm/";

export function HeroInstagram() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"waiting" | "loading" | "ready">(
    "waiting",
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!("IntersectionObserver" in window)) {
      setState("loading");
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;

        observer.disconnect();
        setState("loading");
      },
      { rootMargin: "128px 0px" },
    );
    observer.observe(container);

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="absolute inset-0 bg-surface">
      {state !== "ready" && (
        <Image
          src="/images/collab-hero-poster.webp"
          alt=""
          fill
          sizes="(max-width: 1023px) 96vw, 54vw"
          preload
          className="object-cover"
        />
      )}
      {state !== "waiting" && (
        <iframe
          title="Vídeo da COLLAB no Instagram"
          src={`${publication}embed/`}
          className={`absolute inset-0 size-full border-0 ${state === "ready" ? "" : "invisible"}`}
          referrerPolicy="no-referrer"
          allowFullScreen
          onLoad={() => setState("ready")}
          onError={() => setState("waiting")}
        />
      )}
    </div>
  );
}
