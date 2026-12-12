"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import type { ArtistImageRole } from "@/db/schema/enums";

const artistRoleLabels: Record<ArtistImageRole, string> = {
  profile: "Foto de perfil",
  presentation: "Apresentação",
  logo: "Logo",
};

type ProductMediaItem = {
  assetId: string;
  imageId: string | null;
  altText: string;
  displayOrder: number | null;
  linked: boolean;
  isPrimary: boolean;
  status: string;
};

type ArtistMediaItem = {
  assetId: string;
  imageId: string;
  altText: string;
  role: ArtistImageRole;
  status: string;
};

type MediaManagerProps =
  | {
      target: "product";
      targetId: string;
      subjectName: string;
      schemaReady: boolean;
      items: ProductMediaItem[];
      canAssociate: boolean;
    }
  | {
      target: "artist";
      targetId: string;
      subjectName: string;
      schemaReady: boolean;
      logoReady: boolean;
      items: ArtistMediaItem[];
    };

type UploadStatus = {
  id: string;
  name: string;
  state: "processing" | "complete" | "failed";
  message?: string;
};

async function responseMessage(response: Response): Promise<string> {
  const payload = (await response.json().catch(() => null)) as {
    message?: string;
  } | null;
  return payload?.message ?? "A operação não foi concluída.";
}

export function MediaManager(props: MediaManagerProps) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const [altText, setAltText] = useState(`Imagem de ${props.subjectName}`);
  const [artistRole, setArtistRole] = useState<"profile" | "presentation">(
    "profile",
  );
  const [statuses, setStatuses] = useState<UploadStatus[]>([]);
  const [busy, setBusy] = useState(false);

  if (!props.schemaReady) {
    return (
      <div className="rounded-xl border border-warning/30 bg-warning/8 p-4 text-sm leading-6 text-muted">
        A infraestrutura de mídia está preparada, mas a migration
        <code className="mx-1">0003_collab_media_storage</code> ainda depende de
        backup e autorização. Nenhuma imagem foi enviada.
      </div>
    );
  }

  async function uploadFiles(
    files: FileList | null,
    role: ArtistImageRole = artistRole,
  ) {
    if (!files?.length || !altText.trim()) return;
    const selected = Array.from(files);
    setBusy(true);
    setStatuses(
      selected.map((file) => ({
        id: crypto.randomUUID(),
        name: file.name,
        state: "processing",
      })),
    );
    for (const [index, file] of selected.entries()) {
      try {
        const response = await fetch("/api/admin/media/upload", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": file.type,
            "X-Media-Target": props.target,
            "X-Target-Id": props.targetId,
            "X-File-Name": encodeURIComponent(file.name),
            "X-Alt-Text": encodeURIComponent(altText.trim()),
            "X-Idempotency-Key": crypto.randomUUID(),
            "X-Is-Primary":
              props.target === "product" && props.items.length + index === 0
                ? "true"
                : "false",
            ...(props.target === "artist"
              ? { "X-Artist-Image-Role": role }
              : {}),
          },
          body: file,
        });
        if (!response.ok) throw new Error(await responseMessage(response));
        setStatuses((current) =>
          current.map((status, statusIndex) =>
            statusIndex === index
              ? { ...status, state: "complete", message: "Concluído" }
              : status,
          ),
        );
      } catch (error) {
        setStatuses((current) =>
          current.map((status, statusIndex) =>
            statusIndex === index
              ? {
                  ...status,
                  state: "failed",
                  message:
                    error instanceof Error
                      ? error.message
                      : "Falha segura no upload.",
                }
              : status,
          ),
        );
      }
    }
    setBusy(false);
    if (fileInput.current) fileInput.current.value = "";
    if (logoInput.current) logoInput.current.value = "";
    router.refresh();
  }

  async function mutate(
    assetId: string,
    method: "PATCH" | "DELETE",
    body?: Record<string, unknown>,
  ) {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/media/${assetId}`, {
        method,
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      router.refresh();
    } catch (error) {
      setStatuses([
        {
          name: "Operação",
          id: crypto.randomUUID(),
          state: "failed",
          message: error instanceof Error ? error.message : "Falha segura.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5">
      <div className="grid gap-3 rounded-xl border border-brand/10 bg-background p-4">
        <label className="grid gap-2 text-sm font-bold" htmlFor="media-alt">
          Texto alternativo
          <input
            className="rounded-xl border border-border bg-surface px-3 py-2 font-normal"
            id="media-alt"
            maxLength={300}
            onChange={(event) => setAltText(event.target.value)}
            value={altText}
          />
        </label>
        {props.target === "artist" ? (
          <label className="grid gap-2 text-sm font-bold" htmlFor="media-role">
            Uso da imagem
            <select
              className="rounded-xl border border-border bg-surface px-3 py-2 font-normal"
              id="media-role"
              onChange={(event) =>
                setArtistRole(event.target.value as "profile" | "presentation")
              }
              value={artistRole}
            >
              <option value="profile">Perfil</option>
              <option value="presentation">Apresentação</option>
            </select>
          </label>
        ) : null}
        <input
          accept="image/jpeg,image/png,image/webp"
          aria-label="Selecionar imagens"
          className="min-w-0"
          disabled={busy}
          multiple={props.target === "product"}
          onChange={(event) => void uploadFiles(event.target.files)}
          ref={fileInput}
          type="file"
        />
        {props.target === "artist" && (
          <div className="grid gap-2 border-t border-brand/10 pt-3">
            <label className="text-sm font-bold" htmlFor="artist-logo">
              {props.items.some((item) => item.role === "logo")
                ? "Substituir logo"
                : "Logo (opcional)"}
            </label>
            <input
              accept="image/jpeg,image/png,image/webp"
              className="min-w-0"
              disabled={busy || !props.logoReady}
              id="artist-logo"
              onChange={(event) => void uploadFiles(event.target.files, "logo")}
              ref={logoInput}
              type="file"
            />
            {!props.logoReady && (
              <p className="text-xs text-muted">
                O upload de logo depende da migração 0024.
              </p>
            )}
          </div>
        )}
        <p className="text-xs leading-5 text-muted">
          JPEG, PNG ou WebP; até 12 MB. Metadados são removidos e as variantes
          são geradas no servidor. SVG, GIF e arquivos inconsistentes são
          recusados.
        </p>
      </div>

      {statuses.length ? (
        <ul className="grid gap-2 text-sm" aria-live="polite">
          {statuses.map((status) => (
            <li
              className="rounded-lg border border-brand/10 bg-background p-3"
              key={status.id}
            >
              <strong>{status.name}</strong> · {status.state}
              {status.message ? ` — ${status.message}` : ""}
            </li>
          ))}
        </ul>
      ) : null}

      {props.items.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {props.items.map((item) => (
            <li
              className="overflow-hidden rounded-xl border border-brand/10 bg-background"
              key={item.assetId}
            >
              <div className="relative aspect-square bg-surface">
                <Image
                  alt={item.altText}
                  fill
                  sizes="(max-width: 640px) 100vw, 320px"
                  src={`/media/admin/${item.assetId}/admin_thumbnail`}
                  unoptimized
                />
              </div>
              <div className="grid gap-3 p-4 text-sm">
                <a
                  className="text-link"
                  target="_blank"
                  rel="noreferrer"
                  href={`/media/admin/${item.assetId}/${props.target === "product" ? "gallery" : "admin_thumbnail"}`}
                >
                  {item.altText}
                </a>
                <p className="text-xs text-muted">
                  {"role" in item
                    ? artistRoleLabels[item.role]
                    : `${item.linked ? "Na galeria" : "Privada"}${item.displayOrder === null ? "" : ` · posição ${item.displayOrder + 1}`}${item.isPrimary ? " · capa" : ""}`}
                  {` · ${item.status}`}
                </p>
                {props.target === "product" &&
                "linked" in item &&
                item.linked ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="button-secondary"
                      disabled={busy}
                      onClick={() =>
                        void mutate(item.assetId, "PATCH", { direction: "up" })
                      }
                      type="button"
                    >
                      Subir
                    </button>
                    <button
                      className="button-secondary"
                      disabled={busy}
                      onClick={() =>
                        void mutate(item.assetId, "PATCH", {
                          direction: "down",
                        })
                      }
                      type="button"
                    >
                      Descer
                    </button>
                    {!item.isPrimary ? (
                      <button
                        className="button-secondary"
                        disabled={busy}
                        onClick={() =>
                          void mutate(item.assetId, "PATCH", {
                            makePrimary: true,
                          })
                        }
                        type="button"
                      >
                        Definir capa
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {props.target === "product" &&
                "linked" in item &&
                item.linked ? (
                  <button
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => {
                      const nextAlt = window.prompt(
                        "Novo texto alternativo:",
                        item.altText,
                      );
                      if (nextAlt !== null) {
                        void mutate(item.assetId, "PATCH", {
                          altText: nextAlt,
                        });
                      }
                    }}
                    type="button"
                  >
                    Editar texto alternativo
                  </button>
                ) : null}
                {props.target === "product" && "linked" in item ? (
                  <button
                    className="button-secondary"
                    disabled={busy || !props.canAssociate}
                    onClick={() =>
                      void mutate(item.assetId, "PATCH", {
                        association: item.linked ? "detach" : "attach",
                        productId: props.targetId,
                      })
                    }
                    type="button"
                  >
                    {item.linked
                      ? "Desvincular da galeria"
                      : "Vincular à galeria"}
                  </button>
                ) : (
                  <button
                    className="button-secondary text-error"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Remover o vínculo desta imagem?")) {
                        void mutate(item.assetId, "DELETE");
                      }
                    }}
                    type="button"
                  >
                    {"role" in item && item.role === "logo"
                      ? "Remover logo"
                      : "Remover"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed border-brand/20 p-4 text-sm text-muted">
          Nenhuma foto processada está disponível.
        </p>
      )}
    </div>
  );
}
