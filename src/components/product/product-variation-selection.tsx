"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import { ProductImageCarousel } from "@/components/product/product-image-carousel";
import type {
  PublicCatalogImage,
  PublicProductVariation,
} from "@/types/public-catalog";

const SelectionContext = createContext<{
  id: string;
  showVariationPhoto: boolean;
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
  const [{ id, showVariationPhoto }, setSelection] = useState(() => {
    const requestedVariation = initialVariationId
      ? variations.find((variation) => variation.id === initialVariationId)
      : undefined;
    const variation =
      requestedVariation ??
      variations.find((option) => option.isDefault) ??
      variations[0];
    return {
      id: variation?.id ?? "",
      showVariationPhoto: !!requestedVariation,
    };
  });

  function select(id: string) {
    setSelection({ id, showVariationPhoto: true });
  }

  return (
    <SelectionContext.Provider value={{ id, showVariationPhoto, select }}>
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
  images,
  carousel,
  children,
}: {
  variations: PublicProductVariation[];
  images: PublicCatalogImage[];
  carousel: boolean;
  children: ReactNode;
}) {
  const { id, showVariationPhoto } = useProductVariationSelection();
  const src = showVariationPhoto
    ? variations.find((variation) => variation.id === id)?.image?.src
    : undefined;
  const photo = src ? images.findIndex((image) => image.src === src) : -1;

  return carousel || photo >= 0 ? (
    <ProductImageCarousel
      key={photo >= 0 ? `${id}:${photo}` : "gallery"}
      images={images}
      initialPhoto={photo >= 0 ? photo : undefined}
    />
  ) : (
    children
  );
}
