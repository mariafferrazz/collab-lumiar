import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  AdminBreadcrumbs,
  AdminEmptyState,
  AdminHeaderLink,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { ArtistVideoManager } from "@/components/admin/artist-video-manager";
import { MediaManager } from "@/components/admin/media-manager";
import { isUuid } from "@/lib/admin/validation";
import { readArtistBiography } from "@/lib/catalog/artist-biography";
import { ELISA_QUADROS_ID } from "@/lib/media/elisa-originals";
import { adminCatalog } from "@/lib/server/admin/catalog";
import { requireAdminSession } from "@/lib/server/auth-session";
import { readArtistVideo } from "@/lib/server/media/artist-video";
import { listAdminArtistMedia } from "@/lib/server/media/repository";

export const instant = false;

export const metadata: Metadata = {
  title: "Detalhes do artista — Administração",
};

export default async function ArtistDetailPage({
  params,
}: PageProps<"/admin/artistas/[id]">) {
  await requireAdminSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [detail, media] = await Promise.all([
    adminCatalog.artist(id),
    listAdminArtistMedia(id),
  ]);
  if (!detail) notFound();
  const video = await readArtistVideo(id)
    .then((item) => ({
      available: true,
      saved: item ? { version: item.version, seconds: item.seconds } : null,
    }))
    .catch(() => ({ available: false, saved: null }));
  const { biography, brandName, brandInstagramHandle } = readArtistBiography(
    detail.artist.biography,
  );

  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Artistas", href: "/admin/artistas" },
          { label: detail.artist.artisticName },
        ]}
      />
      <AdminPageHeader
        action={
          <AdminHeaderLink
            href={`/admin/artistas/${id}/editar`}
            icon="edit"
            primary
          >
            Editar perfil
          </AdminHeaderLink>
        }
        title={detail.artist.artisticName}
      />
      <section className="grid gap-4 rounded-2xl border border-brand/12 bg-surface p-6 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-xs font-bold uppercase text-muted">Status</p>
          <div className="mt-2">
            <AdminStatusBadge
              status={detail.artist.isActive ? "active" : "inactive"}
            />
          </div>
        </div>
        <div>
          <p className="text-xs font-bold uppercase text-muted">Marca</p>
          <p className="mt-2 text-sm">{brandName ?? "Não informada"}</p>
          {brandInstagramHandle && (
            <p className="mt-1 text-sm text-muted">@{brandInstagramHandle}</p>
          )}
        </div>
        <div>
          <p className="text-xs font-bold uppercase text-muted">
            Instagram do artista
          </p>
          <p className="mt-2 text-sm">
            {detail.artist.instagramHandle
              ? `@${detail.artist.instagramHandle}`
              : "Não informado"}
          </p>
        </div>
        <div>
          <p className="text-xs font-bold uppercase text-muted">
            Produtos vinculados
          </p>
          <p className="mt-2 font-display text-3xl text-brand">
            {detail.products.length}
          </p>
        </div>
      </section>
      {biography && (
        <details className="rounded-2xl border border-brand/12 bg-surface px-4 py-3">
          <summary className="cursor-pointer text-sm font-bold text-brand">
            Biografia
          </summary>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted">
            {biography}
          </p>
        </details>
      )}
      <section
        id="imagens"
        className="rounded-2xl border border-brand/12 bg-surface p-6"
      >
        <h2 className="font-display text-3xl text-brand">Imagens do artista</h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          Só as imagens processadas de artistas ativos aparecem na vitrine.
        </p>
        <div className="mt-5">
          <MediaManager
            items={media.items}
            key={id}
            logoReady={media.logoReady}
            schemaReady={media.schemaReady}
            subjectName={detail.artist.artisticName}
            target="artist"
            targetId={id}
          />
        </div>
      </section>
      <section
        id="video"
        className="rounded-2xl border border-brand/12 bg-surface p-6"
      >
        <h2 className="font-display text-3xl text-brand">
          Vídeo de apresentação
        </h2>
        <ArtistVideoManager
          key={id}
          artistId={id}
          initialVideo={video.saved}
          storageAvailable={video.available}
          originalAvailable={id === ELISA_QUADROS_ID}
        />
      </section>
      <section>
        <h2 className="font-display text-3xl text-brand">
          Produtos do artista
        </h2>
        {detail.products.length ? (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {detail.products.map((product) => (
              <li
                className="rounded-xl border border-brand/12 bg-surface p-4"
                key={product.id}
              >
                <Link
                  className="font-bold hover:text-brand"
                  href={`/admin/produtos/${product.id}`}
                >
                  {product.name}
                </Link>
                <div className="mt-2">
                  <AdminStatusBadge status={product.status} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <AdminEmptyState title="Nenhum produto vinculado" />
        )}
      </section>
    </div>
  );
}
