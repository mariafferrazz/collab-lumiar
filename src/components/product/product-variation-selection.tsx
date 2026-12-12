"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import { ProductImageCarousel } from "@/components/product/product-image-carousel";
import type { PublicProductVariation } from "@/types/public-catalog";

const SelectionContext = createContext<{
  id: string;
  select: (id: string) => void;
} | null>(null);

export function ProductVariationSelection({
  variations,
  children,
  initialVariationId,
}: {
  initialVariationId?: string;
  variations: PublicProductVariation[];
  children: ReactNode;
}) {
  const [id, select] = useState(
    (
      variations.find(({ id }) => id === initialVariationId) ??
      variations.find((variation) => variation.isDefault) ??
      variations[0]
    )?.id ?? "",
  );
  return (
    <SelectionContext.Provider value={{ id, select }}>
      {children}
    </SelectionContext.Provider>
  );
}

export function useProductVariationSelection() {
  const selection = useContext(SelectionContext);
  if (!selection) {
    throw new Error("A seleção de variação requer um produto.");
  }
  return selection;
}

export function SelectedVariationGallery({
  variations,
  children,
}: {
  variations: PublicProductVariation[];
  children: ReactNode;
}) {
  const { id } = useProductVariationSelection();
  const image = variations.find((variation) => variation.id === id)?.image;

  return image?.src ? (
    <ProductImageCarousel key={image.src} images={[image]} />
  ) : (
    children
  );
}
