"use client";

import { useEffect, useRef, useState } from "react";
import { CatalogImage } from "@/components/catalog/catalog-image";
import { useHomeGalleryMotion } from "@/components/catalog/home-carousel";
import type { PublicCatalogImage } from "@/types/public-catalog";

const sizes = "(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 25vw";

export function HomeProductGallery({
  images,
  productId,
}: {
  images: PublicCatalogImage[];
  productId: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { frame, registerGallery } = useHomeGalleryMotion(productId);
  const [preloading, setPreloading] = useState(false);
  const count = images.length;
  const current = frame.current % count;
  const previous = frame.previous % count;
  const next = (current + 1) % count;

  useEffect(() => {
    const gallery = ref.current;
    if (!gallery || count < 2 || !registerGallery) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let nearby = false;
    function update() {
      setPreloading(nearby && !reduced.matches);
    }
    // Start loading before the slide crosses the edge of the horizontal scroller.
    const margins = { rootMargin: "240px 0px", scrollMargin: "0px 65%" };
    const observer = new IntersectionObserver(([entry]) => {
      nearby = entry.isIntersecting;
      update();
    }, margins);
    observer.observe(gallery);
    reduced.addEventListener("change", update);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", update);
    };
  }, [count, registerGallery]);

  useEffect(() => {
    const gallery = ref.current;
    const card = gallery?.closest("article");
    const incoming =
      gallery?.querySelector<HTMLImageElement>("[data-next] img");
    if (!preloading || !registerGallery || !card || !incoming) return;

    let active = true;
    let decoded = "";
    function decodeIncoming() {
      if (!incoming?.complete || !incoming.naturalWidth) return;
      const src = incoming.currentSrc;
      void incoming.decode().then(
        () => {
          if (active && incoming.currentSrc === src) decoded = src;
        },
        () => undefined,
      );
    }
    incoming.addEventListener("load", decodeIncoming);
    decodeIncoming();

    const unregister = registerGallery(productId, (canHover) => {
      if (
        !decoded ||
        decoded !== incoming.currentSrc ||
        !incoming.complete ||
        !incoming.naturalWidth ||
        card.matches(":focus-within") ||
        (canHover && card.matches(":hover"))
      ) {
        return null;
      }
      return { index: next, imageCount: count };
    });

    return () => {
      active = false;
      incoming.removeEventListener("load", decodeIncoming);
      unregister();
    };
  }, [count, next, preloading, productId, registerGallery]);

  const layers = preloading
    ? Array.from(new Set([previous, current, next]))
    : [current];
  return (
    <div className="pointer-events-none absolute inset-0 isolate" ref={ref}>
      {layers.map((index) => {
        const selected = index === current;
        const upcoming = index === next && !selected;
        return (
          <div
            aria-hidden={!selected || undefined}
            className={`absolute inset-0 bg-sand motion-safe:transition-opacity motion-safe:duration-500 ${
              selected
                ? "z-10 opacity-100"
                : index === previous
                  ? "z-0 opacity-0 motion-safe:delay-500"
                  : "opacity-0"
            }`}
            data-next={upcoming ? "" : undefined}
            key={images[index].src ?? index}
          >
            <CatalogImage
              image={images[index]}
              sizes={sizes}
              className="object-contain"
              eager={upcoming}
            />
          </div>
        );
      })}
    </div>
  );
}
