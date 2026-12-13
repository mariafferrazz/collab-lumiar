"use client";

import { useEffect } from "react";
import { readCatalogSequence } from "@/lib/catalog/balanced-order";

export function CatalogSequence({ sequence }: { sequence: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (
      url.pathname !== "/produtos" ||
      readCatalogSequence(url.searchParams.get("sequencia"))
    ) {
      return;
    }
    url.searchParams.set("sequencia", sequence);
    window.history.replaceState(null, "", url);
  }, [sequence]);

  return null;
}
