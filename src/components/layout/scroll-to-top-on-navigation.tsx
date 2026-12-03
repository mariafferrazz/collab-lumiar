"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

function scrollToFragmentWhenReady(url: URL) {
  let fragment = url.hash.slice(1);
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // Identificadores com percentuais literais continuam válidos.
  }

  const deadline = performance.now() + 5_000;
  let retry: number;

  function tryScroll() {
    if (window.location.href === url.href) {
      const target =
        document.getElementById(fragment) ??
        document.getElementsByName(fragment)[0];
      if (target?.getClientRects().length) {
        target.scrollIntoView({ block: "start" });
        return;
      }
    }

    // O destino pode estar atrás de um Suspense quando o Link troca a URL.
    if (performance.now() < deadline) {
      retry = window.setTimeout(tryScroll, 50);
    }
  }

  retry = window.setTimeout(tryScroll, 0);
  return () => window.clearTimeout(retry);
}

function scrollToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

export function ScrollToTopOnNavigation() {
  const pathname = usePathname();
  useEffect(() => {
    const previousRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) scrollToTop();
    }

    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.history.scrollRestoration = previousRestoration;
    };
  }, []);

  useEffect(() => {
    if (pathname) scrollToTop();
  }, [pathname]);

  useEffect(() => {
    let cancelFragmentScroll: (() => void) | undefined;

    function onAnchorClick(event: MouseEvent) {
      if (
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !(event.target instanceof Element)
      ) {
        return;
      }

      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !link ||
        link.hasAttribute("download") ||
        (link.target && link.target !== "_self")
      ) {
        return;
      }

      const url = new URL(link.href);
      const current = window.location;
      if (
        !url.hash ||
        url.origin !== current.origin ||
        url.pathname !== current.pathname
      ) {
        return;
      }

      cancelFragmentScroll?.();
      cancelFragmentScroll = scrollToFragmentWhenReady(url);
    }

    document.addEventListener("click", onAnchorClick);
    return () => {
      document.removeEventListener("click", onAnchorClick);
      cancelFragmentScroll?.();
    };
  }, []);

  return null;
}
