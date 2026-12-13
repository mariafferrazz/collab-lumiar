"use client";

import { getImageProps } from "next/image";
import { useEffect, useMemo, useRef } from "react";
import { CatalogImage } from "@/components/catalog/catalog-image";
import { useHomeGalleryMotion } from "@/components/catalog/home-carousel";
import type { PublicCatalogImage } from "@/types/public-catalog";

const sizes = "(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 25vw";

type ImageRequest = { src: string; srcSet?: string; sizes?: string };
const preloaded = new Map<
  string,
  { image: HTMLImageElement; decodedSrc: string }
>();

function preload(request: ImageRequest | null) {
  if (!request) return false;

  // The original card and its mirror use the same responsive browser request.
  const key = JSON.stringify(request);
  let entry = preloaded.get(key);
  if (!entry) {
    const image = new window.Image();
    const load = { image, decodedSrc: "" };
    preloaded.set(key, load);
    entry = load;
    image.decoding = "async";
    image.fetchPriority = "low";
    const decode = () => {
      const source = image.currentSrc;
      if (!image.complete || !image.naturalWidth || !source) return;
      void image.decode().then(
        () => {
          if (image.currentSrc === source && image.naturalWidth) {
            load.decodedSrc = source;
          }
        },
        () => undefined,
      );
    };
    image.addEventListener("load", decode);
    if (request.sizes) image.sizes = request.sizes;
    if (request.srcSet) image.srcset = request.srcSet;
    image.src = request.src;
    decode();
  }
  return (
    !!entry.decodedSrc &&
    entry.image.currentSrc === entry.decodedSrc &&
    entry.image.complete &&
    entry.image.naturalWidth > 0
  );
}

export function HomeProductGallery({
  images,
  productId,
}: {
  images: PublicCatalogImage[];
  productId: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { frame, registerGallery } = useHomeGalleryMotion(productId);
  const count = images.length;
  const current = frame.current % Math.max(count, 1);
  const previous = frame.previous % Math.max(count, 1);
  const next = (current + 1) % Math.max(count, 1);
  const requests = useMemo(
    () =>
      images.map(({ src }) => {
        if (!src || count < 2) return null;
        const { props } = getImageProps({
          src,
          alt: "",
          fill: true,
          sizes,
          unoptimized: src.startsWith("/media/"),
        });
        return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
      }),
    [count, images],
  );

  useEffect(() => {
    const card = ref.current?.closest("article");
    if (!registerGallery || !card || count < 2) return;

    return registerGallery(productId, {
      imageCount: count,
      isReady: (index) => preload(requests[index]),
      isInteracting: (canHover) =>
        !card.closest("[inert]") &&
        (card.matches(":focus-within, :active") ||
          (canHover && card.matches(":hover"))),
    });
  }, [count, productId, registerGallery, requests]);

  useEffect(() => {
    if (
      count < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    preload(requests[current]);
    preload(requests[next]);
  }, [count, current, next, requests]);

  if (!count) return null;

  const layers = new Set([previous, current, next]);
  return (
    <div className="pointer-events-none absolute inset-0 isolate" ref={ref}>
      {[...layers].map((index) => {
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
