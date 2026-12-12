import "server-only";

import { createHash } from "node:crypto";
import { isUuid } from "@/lib/admin/validation";
import {
  getPrivateMediaObject,
  putPrivateMediaObject,
} from "@/lib/server/media/storage";
import type { AdminProductPreview } from "@/types/public-catalog";

export type CatalogReview = {
  productId: string;
  name: string;
  description: string;
  material: string | null;
  productionTechnique: string | null;
  characteristics: Record<string, unknown>;
  images: { id: string; order: number; alt: string; primary: boolean }[];
  variations: { id: string; characteristics: Record<string, unknown> }[];
  alerts: string[];
};

export type ReviewMedia = {
  assetId: string;
  imageId: string | null;
  altText: string;
  displayOrder: number | null;
  isPrimary: boolean;
  status: string;
  linked: boolean;
};

const maxReferenceBytes = 96_000;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function check(value: unknown, id: string): value is CatalogReview {
  const text = (part: unknown, max: number) =>
    typeof part === "string" && part.length <= max;
  return (
    isUuid(id) &&
    object(value) &&
    value.productId === id &&
    text(value.name, 180) &&
    text(value.description, 10_000) &&
    (value.material === null || text(value.material, 160)) &&
    (value.productionTechnique === null ||
      text(value.productionTechnique, 160)) &&
    object(value.characteristics) &&
    Array.isArray(value.images) &&
    value.images.length <= 12 &&
    value.images.every(
      (image) =>
        object(image) &&
        typeof image.id === "string" &&
        isUuid(image.id) &&
        text(image.alt, 300) &&
        typeof image.primary === "boolean" &&
        typeof image.order === "number" &&
        Number.isSafeInteger(image.order) &&
        image.order >= 0,
    ) &&
    Array.isArray(value.variations) &&
    value.variations.length <= 100 &&
    value.variations.every(
      (variation) =>
        object(variation) &&
        typeof variation.id === "string" &&
        isUuid(variation.id) &&
        object(variation.characteristics),
    ) &&
    Array.isArray(value.alerts) &&
    value.alerts.length <= 20 &&
    value.alerts.every((alert) => text(alert, 1200))
  );
}

function objectKey(productId: string) {
  return `private/catalog-review/${productId}/reference.json`;
}

export async function readCatalogReview(productId: string) {
  if (!isUuid(productId)) return null;
  try {
    const object = await getPrivateMediaObject(objectKey(productId));
    if (
      !object.Body ||
      !object.ContentLength ||
      object.ContentLength > maxReferenceBytes
    )
      return null;
    const bytes = await object.Body.transformToByteArray();
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (object.Metadata?.sha256 !== hash) return null;
    const value: unknown = JSON.parse(Buffer.from(bytes).toString("utf8"));
    return check(value, productId) ? value : null;
  } catch (error) {
    // Media storage availability must not block editing the existing product.
    if (
      !(
        error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)
      )
    ) {
      console.warn("[catalog-review] Referência privada indisponível.");
    }
    return null;
  }
}

export async function storeCatalogReview(value: CatalogReview) {
  if (!check(value, value.productId))
    throw new Error("Referência de revisão inválida.");
  const bytes = Buffer.from(JSON.stringify(value), "utf8");
  if (bytes.length > maxReferenceBytes)
    throw new Error("Referência de revisão muito grande.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await putPrivateMediaObject({
    key: objectKey(value.productId),
    bytes,
    contentType: "application/json",
    sha256,
  });
  return sha256;
}

export function previewCatalogReview(
  product: AdminProductPreview,
  review: CatalogReview,
  media: readonly ReviewMedia[],
): AdminProductPreview {
  const byImageId = new Map(
    media
      .filter((a) => a.imageId && a.status === "ready")
      .map((a) => [a.imageId, a.assetId]),
  );
  const imageById = new Map(
    review.images.flatMap((row) => {
      const id = byImageId.get(row.id);
      return id
        ? [
            [
              row.id,
              { src: `/media/admin/${id}/gallery`, alt: row.alt },
            ] as const,
          ]
        : [];
    }),
  );
  const referenceVariations = new Map(
    review.variations.map((row) => [row.id, row.characteristics]),
  );
  const byVariant = new Set(
    review.variations.map((row) => row.characteristics.productImageId),
  );
  const variations = product.variations
    .map((variation) => {
      const row = referenceVariations.get(variation.id);
      if (!row) return variation;
      const type = typeof row.Tipo === "string" && row.Tipo ? row.Tipo : null;
      const essence =
        typeof row.Essência === "string" && row.Essência ? row.Essência : null;
      const image =
        typeof row.productImageId === "string"
          ? imageById.get(row.productImageId)
          : undefined;
      return {
        ...variation,
        label: type ?? essence ?? variation.label,
        optionName: type ? "Tipo" : essence ? "Essência" : variation.optionName,
        image,
      };
    })
    .toSorted(
      (a, b) =>
        Number(
          referenceVariations.get(a.id)?.displayOrder ??
            Number.MAX_SAFE_INTEGER,
        ) -
        Number(
          referenceVariations.get(b.id)?.displayOrder ??
            Number.MAX_SAFE_INTEGER,
        ),
    );
  const images = review.images
    .toSorted((a, b) => a.order - b.order)
    .filter((row) => row.primary || !byVariant.has(row.id))
    .flatMap((row) => imageById.get(row.id) ?? []);
  const first = review.images.find((row) => row.primary);
  return {
    ...product,
    name: review.name,
    description: review.description,
    characteristics: review.characteristics,
    material: review.material ?? "",
    productionTechnique: review.productionTechnique ?? "",
    image: (first && imageById.get(first.id)) ?? product.image,
    images,
    variations,
  };
}
