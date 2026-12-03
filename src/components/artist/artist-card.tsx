import Link from "next/link";

import { CatalogImage } from "@/components/catalog/catalog-image";
import { ArrowRightIcon } from "@/components/ui/icons";
import type { PublicArtist } from "@/types/public-catalog";

const imageSizes = "(max-width: 640px) 92vw, (max-width: 1024px) 46vw, 25vw";

export function ArtistCard({ artist }: { artist: PublicArtist }) {
  return (
    <article>
      <Link
        className="group block h-full overflow-hidden rounded-[1.6rem] border border-brand/12 bg-surface transition duration-300 hover:-translate-y-0.5 hover:border-brand/25 hover:shadow-[0_18px_45px_rgba(137,14,25,0.08)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        href={`/artistas/${artist.pathSegment}`}
        aria-label={`Conhecer o perfil de ${artist.name}`}
      >
        <div className="relative aspect-[4/5] overflow-hidden bg-sand">
          <CatalogImage
            image={artist.image}
            sizes={imageSizes}
            className="object-cover transition duration-500 group-hover:scale-[1.025]"
          />
          {artist.brandLogo && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-white opacity-0 group-hover:opacity-100 motion-safe:transition-opacity motion-safe:duration-300"
            >
              <CatalogImage
                image={artist.brandLogo}
                sizes={imageSizes}
                className="object-cover"
              />
            </div>
          )}
          <span className="absolute bottom-3 left-3 rounded-full bg-brand px-3 py-1 text-[0.65rem] font-bold uppercase tracking-[0.12em] text-cream">
            {artist.id.startsWith("demo-")
              ? "Perfil demonstrativo"
              : "Artista ativo"}
          </span>
        </div>
        <div className="p-5">
          {artist.brandName && (
            <p className="text-xs font-bold uppercase tracking-[0.13em] text-brand">
              {artist.brandName}
            </p>
          )}
          <h3 className="mt-2 font-display text-3xl leading-none text-ink">
            {artist.name}
          </h3>
          <p className="mt-3 text-sm leading-6 text-ink/65">
            {artist.biography.length > 145
              ? `${artist.biography.slice(0, 142).trimEnd()}…`
              : artist.biography}
          </p>
          <span className="text-link mt-5">
            Conhecer o perfil
            <ArrowRightIcon className="size-4" />
          </span>
        </div>
      </Link>
    </article>
  );
}
