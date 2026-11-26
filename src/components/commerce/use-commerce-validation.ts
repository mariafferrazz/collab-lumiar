"use client";

import { useEffect, useState } from "react";

import { useCommerce } from "@/components/commerce/commerce-provider";
import type { CommerceValidationResponse } from "@/types/commerce";

export function useCommerceValidation() {
  const commerce = useCommerce();
  const [data, setData] = useState<CommerceValidationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!commerce.hydrated) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void fetch("/api/storefront/commerce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cart: commerce.cart,
        favoriteProductIds: commerce.favoriteProductIds,
      }),
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Falha na revalidação pública.");
        return (await response.json()) as CommerceValidationResponse;
      })
      .then(setData)
      .catch((requestError: unknown) => {
        if (
          requestError instanceof DOMException &&
          requestError.name === "AbortError"
        ) {
          return;
        }
        setError("Não foi possível atualizar a disponibilidade dos itens.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [commerce.cart, commerce.favoriteProductIds, commerce.hydrated]);

  return { ...commerce, data, loading, error };
}
