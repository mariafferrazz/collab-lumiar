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
  const { paused, frame, advanceGallery } = useHomeGalleryMotion(productId);
  const [visible, setVisible] = useState(false);
  const count = images.length;
  const current = frame.current % count;
  const previous = frame.previous % count;
  const next = (current + 1) % count;

  useEffect(() => {
    const gallery = ref.current;
    if (!gallery || count < 2) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    function update() {
      setVisible(inView && !reduced.matches);
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView = entry.isIntersecting;
        update();
      },
      { threshold: 0.15 },
    );
    observer.observe(gallery);
    reduced.addEventListener("change", update);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", update);
    };
  }, [count]);

  useEffect(() => {
    const gallery = ref.current;
    const card = gallery?.closest("article");
    if (!gallery || !card || count < 2 || !visible || paused || !advanceGallery)
      return;

    const mouse = window.matchMedia("(any-hover: hover)");
    const timer = window.setInterval(() => {
      if (
        document.hidden ||
        card.closest("[inert]") ||
        card.matches(":focus-within") ||
        (mouse.matches && card.matches(":hover"))
      )
        return;

      // Keep the current image visible until the incoming one can be shown.
      const incoming =
        gallery.querySelector<HTMLImageElement>("[data-next] img");
      if (incoming?.complete && incoming.naturalWidth) {
        advanceGallery(productId, count);
      }
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [advanceGallery, count, paused, productId, visible]);

  const layers = visible
    ? Array.from(new Set([previous, current, next]))
    : [current];
  return (
    <div className="pointer-events-none absolute inset-0 isolate" ref={ref}>
      {layers.map((index) => (
        <div
          aria-hidden={index !== current || undefined}
          className={`absolute inset-0 motion-safe:transition-opacity motion-safe:duration-500 ${index === current ? "z-10 opacity-100" : "opacity-0"}`}
          data-next={index === next && index !== current ? "" : undefined}
          key={images[index].src ?? index}
        >
          <CatalogImage
            image={images[index]}
            sizes={sizes}
            className="object-contain"
          />
        </div>
      ))}
    </div>
  );
}
