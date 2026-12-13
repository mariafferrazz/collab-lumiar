"use client";

import {
  Children,
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowRightIcon } from "@/components/ui/icons";
import { balanceProductOrder } from "@/lib/catalog/balanced-order";
import { shuffle } from "@/lib/catalog/shuffle";

type GalleryFrame = { current: number; previous: number };
type GalleryRegistration = {
  imageCount: number;
  isReady: (index: number) => boolean;
  isInteracting: (canHover: boolean) => boolean;
};
const firstFrame: GalleryFrame = { current: 0, previous: 0 };
const HomeCarouselMotion = createContext<{
  frames: ReadonlyMap<string, GalleryFrame>;
  registerGallery: (
    productId: string,
    gallery: GalleryRegistration,
  ) => () => void;
} | null>(null);

export function useHomeGalleryMotion(productId: string) {
  const motion = useContext(HomeCarouselMotion);
  return {
    frame: motion?.frames.get(productId) ?? firstFrame,
    registerGallery: motion?.registerGallery,
  };
}

const pixelsPerMillisecond = 0.028;
const interactionDelay = 850;

export function HomeCarousel({
  children,
  label,
  productGroups,
  rotatingImages = false,
}: {
  children: ReactNode;
  label: string;
  productGroups?: { artistId: string; categoryId: string | null }[];
  rotatingImages?: boolean;
}) {
  const viewportId = useId();
  const viewportRef = useRef<HTMLElement>(null);
  const firstCycleRef = useRef<HTMLUListElement>(null);
  const secondCycleRef = useRef<HTMLUListElement>(null);
  const shown = useRef(false);
  const interactionTime = useRef(-Infinity);
  const [visitOrder, setVisitOrder] = useState<number[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [frames, setFrames] = useState(() => new Map<string, GalleryFrame>());
  const galleries = useRef(new Map<string, Set<GalleryRegistration>>());
  const registerGallery = useCallback(
    (productId: string, gallery: GalleryRegistration) => {
      const copies = galleries.current.get(productId) ?? new Set();
      copies.add(gallery);
      galleries.current.set(productId, copies);
      return () => {
        copies.delete(gallery);
        if (!copies.size) galleries.current.delete(productId);
      };
    },
    [],
  );

  const advance = useEffectEvent((canHover: boolean) => {
    if (paused || document.hidden) return;

    const updates = new Map<string, GalleryFrame>();
    for (const [productId, copies] of galleries.current) {
      const gallery = copies.values().next().value;
      if (!gallery || [...copies].some((copy) => copy.isInteracting(canHover)))
        continue;

      const current =
        (frames.get(productId)?.current ?? 0) % gallery.imageCount;
      const next = (current + 1) % gallery.imageCount;
      if (gallery.isReady(next)) {
        updates.set(productId, { current: next, previous: current });
      }
    }
    if (updates.size) setFrames(new Map([...frames, ...updates]));
  });

  useEffect(() => {
    if (!rotatingImages) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mouse = window.matchMedia("(any-hover: hover)");
    const timer = window.setInterval(() => {
      if (!reduced.matches) advance(mouse.matches);
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [rotatingImages]);
  const cards = Children.toArray(children);
  const count = cards.length;
  const ordered =
    visitOrder?.length === count
      ? visitOrder.map((index) => cards[index])
      : cards;

  const reorderForVisit = useEffectEvent((size: number) => {
    const indices = Array.from({ length: size }, (_, index) => index);
    return productGroups?.length === size
      ? balanceProductOrder(indices, (index) => productGroups[index])
      : shuffle(indices);
  });

  useLayoutEffect(() => {
    function startVisit() {
      setVisitOrder(reorderForVisit(count));
      setPaused(false);
      setFrames(new Map());
      if (viewportRef.current) viewportRef.current.scrollLeft = 0;
    }

    // React can restore the Home from its preserved state on navigation back.
    if (shown.current) startVisit();
    let active = true;
    queueMicrotask(() => {
      if (active) shown.current = true;
    });
    function restoreFromHistory(event: PageTransitionEvent) {
      if (event.persisted) startVisit();
    }
    window.addEventListener("pageshow", restoreFromHistory);
    return () => {
      active = false;
      window.removeEventListener("pageshow", restoreFromHistory);
    };
  }, [count]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const first = firstCycleRef.current;
    const second = secondCycleRef.current;
    if (!viewport || !first || !second) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mouse = window.matchMedia("(any-hover: hover)");
    let length = 0;
    let slideWidth = 0;
    let firstTrailingIndex = -1;
    let lastWrite = viewport.scrollLeft;
    let position = lastWrite;
    let dragging = false;
    let frame = 0;
    let previousTime = 0;

    function syncCopies() {
      if (!viewport || !first || !second || !slideWidth) return;
      const trailing = Math.min(
        count,
        Math.floor((viewport.scrollLeft + 1) / slideWidth),
      );
      if (trailing === firstTrailingIndex) return;
      firstTrailingIndex = trailing;
      // Only one interactive copy of each card is available at the seam.
      for (let index = 0; index < count; index += 1) {
        first.children[index].toggleAttribute("inert", index < trailing);
        second.children[index].toggleAttribute("inert", index >= trailing);
      }
    }

    function measure() {
      if (!first) return;
      length = first.getBoundingClientRect().width;
      slideWidth = length / count;
      firstTrailingIndex = -1;
      syncCopies();
    }

    function scroll() {
      if (viewport && viewport.scrollLeft !== lastWrite) {
        interactionTime.current = performance.now();
      }
      syncCopies();
    }

    function animate(now: number) {
      if (!viewport) return;
      frame = requestAnimationFrame(animate);
      if (
        !length ||
        document.hidden ||
        dragging ||
        (mouse.matches && viewport.matches(":hover")) ||
        viewport.matches(":focus-within") ||
        now - interactionTime.current < interactionDelay
      ) {
        previousTime = 0;
        return;
      }
      if (!previousTime || viewport.scrollLeft !== lastWrite) {
        position = viewport.scrollLeft;
      }
      const elapsed = previousTime ? Math.min(now - previousTime, 50) : 0;
      previousTime = now;
      position = (position + elapsed * pixelsPerMillisecond) % length;
      viewport.scrollLeft = position;
      lastWrite = viewport.scrollLeft;
    }

    function startDrag() {
      dragging = true;
      interactionTime.current = performance.now();
    }

    function stopDrag() {
      if (!dragging) return;
      dragging = false;
      interactionTime.current = performance.now();
    }

    let visible = false;
    function updatePlayback() {
      cancelAnimationFrame(frame);
      previousTime = 0;
      if (visible && !paused && !reduced.matches) {
        frame = requestAnimationFrame(animate);
      }
    }

    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updatePlayback();
    });
    const resize = new ResizeObserver(measure);
    measure();
    resize.observe(first);
    visibility.observe(viewport);
    reduced.addEventListener("change", updatePlayback);
    viewport.addEventListener("scroll", scroll, { passive: true });
    viewport.addEventListener("pointerdown", startDrag, { passive: true });
    window.addEventListener("pointerup", stopDrag, { passive: true });
    window.addEventListener("pointercancel", stopDrag, { passive: true });

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      visibility.disconnect();
      reduced.removeEventListener("change", updatePlayback);
      viewport.removeEventListener("scroll", scroll);
      viewport.removeEventListener("pointerdown", startDrag);
      window.removeEventListener("pointerup", stopDrag);
      window.removeEventListener("pointercancel", stopDrag);
    };
  }, [count, paused]);

  function move(direction: number) {
    const viewport = viewportRef.current;
    const first = firstCycleRef.current;
    if (!viewport || !first) return;

    interactionTime.current = performance.now();
    const length = first.getBoundingClientRect().width;
    const step = length / count;
    const current = viewport.scrollLeft % length;
    const slot =
      direction > 0
        ? Math.floor((current + 1) / step) + 1
        : Math.ceil((current - 1) / step) - 1;
    const target = slot * step;
    // Move between equivalent positions before a manual step crosses the seam.
    const available = viewport.scrollWidth - viewport.clientWidth;
    const base = target < 0 ? length : 0;
    viewport.scrollLeft = current + base;
    viewport.scrollTo({
      left: Math.min(available, target + base),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  return (
    <HomeCarouselMotion.Provider value={{ frames, registerGallery }}>
      <div
        className="home-carousel"
        style={{ "--slide-count": count } as CSSProperties}
      >
        {(count > 1 || rotatingImages) && (
          <div className="home-carousel-controls mb-2 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              className="rounded-full px-3 py-2 text-xs font-bold text-brand hover:underline motion-reduce:hidden"
              aria-controls={viewportId}
              onClick={() => setPaused((value) => !value)}
            >
              {paused ? "Retomar movimento" : "Pausar movimento"}
            </button>
            {count > 1 && (
              <>
                <button
                  type="button"
                  className="grid size-9 place-items-center rounded-full border border-brand/20 bg-surface text-brand hover:border-brand"
                  aria-controls={viewportId}
                  aria-label={`Anterior em ${label}`}
                  onClick={() => move(-1)}
                >
                  <ArrowRightIcon className="size-4 rotate-180" />
                </button>
                <button
                  type="button"
                  className="grid size-9 place-items-center rounded-full border border-brand/20 bg-surface text-brand hover:border-brand"
                  aria-controls={viewportId}
                  aria-label={`Próximo em ${label}`}
                  onClick={() => move(1)}
                >
                  <ArrowRightIcon className="size-4" />
                </button>
              </>
            )}
          </div>
        )}
        <section
          aria-label={label}
          className="home-carousel-viewport py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          id={viewportId}
          ref={viewportRef}
          tabIndex={count > 1 ? 0 : undefined}
        >
          <div className="flex w-max">
            <ul className="home-carousel-cycle" ref={firstCycleRef}>
              {ordered.map((card) => (
                <li className="home-carousel-slide" key={childKey(card)}>
                  {card}
                </li>
              ))}
            </ul>
            {count > 1 && (
              <ul className="home-carousel-cycle" ref={secondCycleRef}>
                {ordered.map((card) => (
                  <li
                    className="home-carousel-slide"
                    inert
                    key={childKey(card)}
                  >
                    {card}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </HomeCarouselMotion.Provider>
  );
}

function childKey(card: ReturnType<typeof Children.toArray>[number]) {
  return typeof card === "object" && "key" in card ? card.key : String(card);
}
