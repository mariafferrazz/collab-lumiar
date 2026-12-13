"use client";

import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

type ExpandableContentProps = {
  children: ReactNode;
  className?: string;
  mediaId?: string;
};

function verticalMargins(element: Element) {
  const { marginTop, marginBottom } = getComputedStyle(element);
  return Number.parseFloat(marginTop) + Number.parseFloat(marginBottom);
}

function completeLinesHeight(content: HTMLElement, available: number) {
  const top = content.getBoundingClientRect().top;
  const textNodes = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let bottom = 0;
  for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      const lineBottom = Math.ceil(rect.bottom - top);
      if (lineBottom <= available) bottom = Math.max(bottom, lineBottom);
    }
  }
  return bottom || available;
}

export function ExpandableContent({
  children,
  className,
  mediaId,
}: ExpandableContentProps) {
  const id = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [collapsedHeight, setCollapsedHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;

    const column = container.parentElement;
    const media = mediaId ? document.getElementById(mediaId) : null;
    const desktop = window.matchMedia("(min-width: 64rem)");

    function measure() {
      if (!container || !content) return;
      const rem = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      let available = 15 * rem;
      if (desktop.matches && column && media) {
        const { paddingTop, paddingBottom } = getComputedStyle(column);
        const fixedHeight = Array.from(column.children).reduce(
          (height, sibling) =>
            sibling === container
              ? height
              : height +
                sibling.getBoundingClientRect().height +
                verticalMargins(sibling),
          Number.parseFloat(paddingTop) +
            Number.parseFloat(paddingBottom) +
            verticalMargins(container),
        );
        available = Math.max(9 * rem, media.clientHeight - fixedHeight);
      }

      // Reserve the height of the button and its gap only when it is needed.
      setCollapsedHeight(
        content.scrollHeight > available
          ? completeLinesHeight(content, available - 2.5 * rem)
          : null,
      );
    }

    function revealFocusedContent(event: FocusEvent) {
      if (
        event.target instanceof HTMLElement &&
        event.target.getBoundingClientRect().bottom >
          (content?.parentElement?.getBoundingClientRect().bottom ?? Infinity)
      ) {
        setExpanded(true);
      }
    }

    measure();
    content.addEventListener("focusin", revealFocusedContent);
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    if (media && column) {
      observer.observe(media);
      for (const sibling of column.children) {
        if (sibling !== container) observer.observe(sibling);
      }
    }
    desktop.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      content.removeEventListener("focusin", revealFocusedContent);
      desktop.removeEventListener("change", measure);
    };
  }, [mediaId]);

  const hasOverflow = collapsedHeight !== null;

  return (
    <div className={className} ref={containerRef}>
      <div
        className="overflow-clip"
        id={id}
        style={{
          maxHeight: expanded ? undefined : (collapsedHeight ?? undefined),
        }}
      >
        <div className="flow-root [overflow-wrap:anywhere]" ref={contentRef}>
          {children}
        </div>
      </div>
      {hasOverflow && (
        <button
          aria-controls={id}
          aria-expanded={expanded}
          className="mt-2 inline-flex h-8 cursor-pointer items-center gap-2 rounded-sm text-sm font-bold text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          onClick={(event) => {
            setExpanded(!expanded);
            if (!expanded) return;

            const button = event.currentTarget;
            requestAnimationFrame(() => {
              if (!button.isConnected) return;
              const { top, bottom } = button.getBoundingClientRect();
              if (
                top < window.innerHeight / 10 ||
                bottom > window.innerHeight
              ) {
                button.scrollIntoView({ block: "center", behavior: "instant" });
              }
            });
          }}
          type="button"
        >
          {expanded ? "− Ver menos" : "+ Ver mais"}
        </button>
      )}
    </div>
  );
}
