"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { CatalogImage } from "@/components/catalog/catalog-image";
import type { PublicCatalogImage } from "@/types/public-catalog";

export function ProductImageCarousel({
  images,
  initialPhoto,
}: {
  images: PublicCatalogImage[];
  initialPhoto?: number;
}) {
  const galleryRef = useRef<HTMLElement>(null);
  const pointerInteracting = useRef(false);
  const [index, setIndex] = useState(initialPhoto ?? 0);
  const [rotating, setRotating] = useState(initialPhoto === undefined);
  const total = images.length;
  const current = index % total;
  const image = images[current];

  useLayoutEffect(() => {
    // O App Router preserva o estado da galeria quando oculta a página.
    return () => {
      pointerInteracting.current = false;
      setIndex(initialPhoto ?? 0);
      setRotating(initialPhoto === undefined);
    };
  }, [initialPhoto]);

  useEffect(() => {
    if (!rotating || total < 2) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      const gallery = galleryRef.current;
      if (
        !gallery ||
        reducedMotion.matches ||
        document.hidden ||
        gallery.matches(":focus-within") ||
        pointerInteracting.current
      ) {
        return;
      }
      setIndex((previous) => (previous + 1) % total);
    }, 4_000);

    return () => window.clearInterval(timer);
  }, [rotating, total]);

  function selectPhoto(position: number) {
    setRotating(false);
    setIndex((position + total) % total);
  }

  if (!image) return null;

  return (
    <section
      ref={galleryRef}
      aria-label="Galeria do produto"
      onPointerMove={(event) => {
        // O ponteiro pode ficar sobre a galeria após a troca de rota.
        if (event.pointerType === "mouse") pointerInteracting.current = true;
      }}
      onPointerLeave={() => {
        pointerInteracting.current = false;
      }}
    >
      <div className="relative aspect-[4/5] overflow-hidden rounded-[1.6rem] bg-sand">
        <CatalogImage
          image={image}
          eager
          sizes="(max-width: 1024px) 92vw, 52vw"
          className="object-contain"
        />
      </div>
      {total > 1 && (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <button
              className="button-secondary"
              onClick={() => selectPhoto(current - 1)}
              type="button"
            >
              Anterior
            </button>
            <p
              aria-live={rotating ? "off" : "polite"}
              className="text-sm text-ink/65"
            >
              {current + 1} de {total}
            </p>
            <button
              className="button-secondary"
              onClick={() => selectPhoto(current + 1)}
              type="button"
            >
              Próxima
            </button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {images.map((item, position) => (
              <button
                aria-current={position === current ? "true" : undefined}
                aria-label={`Exibir foto ${position + 1}`}
                className={`grid size-9 place-items-center rounded-full border text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${position === current ? "border-brand bg-brand text-cream" : "border-brand/20 text-brand"}`}
                key={item.src ?? item.alt}
                onClick={() => selectPhoto(position)}
                type="button"
              >
                {position + 1}
              </button>
            ))}
            <button
              className="ml-auto px-2 py-2 text-xs font-bold text-brand motion-reduce:hidden"
              onClick={() => setRotating((previous) => !previous)}
              type="button"
            >
              {rotating ? "Pausar galeria" : "Retomar galeria"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
