import type { ArtistImageRole, MediaVariantKind } from "@/db/schema/enums";

export const CATALOG_IMAGE_MIN_DIMENSION = 500;
export const MEDIA_MAX_FILE_BYTES = 12 * 1024 * 1024;
export const MEDIA_MAX_INPUT_PIXELS = 40_000_000;
export const MEDIA_MAX_PRODUCT_IMAGES = 12;
export const MEDIA_LOCAL_CAPACITY_BYTES = 2 * 1024 * 1024 * 1024;

export const ARTIST_IMAGE_VARIANT = {
  profile: "artist_profile",
  presentation: "presentation",
  logo: "artist_logo",
} as const satisfies Record<ArtistImageRole, MediaVariantKind>;

export function isArtistImageRole(
  value: string | null,
): value is ArtistImageRole {
  return value !== null && Object.hasOwn(ARTIST_IMAGE_VARIANT, value);
}

export type MediaTarget =
  | { type: "product"; id: string }
  | { type: "artist"; id: string; role: ArtistImageRole };

export type ProcessedMediaVariant = {
  kind: MediaVariantKind;
  bytes: Uint8Array;
  contentType: "image/webp";
  width: number;
  height: number;
  sha256: string;
};

export type ProcessedMediaUpload = {
  original: {
    bytes: Uint8Array;
    contentType: "image/jpeg" | "image/png" | "image/webp";
    width: number;
    height: number;
    sha256: string;
  };
  variants: ProcessedMediaVariant[];
};

export class MediaOperationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "MediaOperationError";
  }
}
