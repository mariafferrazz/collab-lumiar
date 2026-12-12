"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import type { ArtistImageRole } from "@/db/schema/enums";
import { MEDIA_MAX_PRODUCT_IMAGES } from "@/lib/media/types";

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
      variationLabelsByImageId?: Record<string, string[]>;
    }
  | {
      target: "artist";
      targetId: string;
      subjectName: string;
      schemaReady: boolean;
      logoReady: boolean;
      items: ArtistMediaItem[];
    };

type MediaItem = ProductMediaItem | ArtistMediaItem;
type UploadStatus = {
  id: string;
  file: File;
  state: "queued" | "uploading" | "processing" | "complete" | "failed";
  progress: number;
  message?: string;
};

const uploadLabels: Record<UploadStatus["state"], string> = {
  queued: "Na fila",
  uploading: "Enviando",
  processing: "Processando imagem",
  complete: "Imagem salva",
  failed: "Falha no envio",
};
const acceptedImages = "image/jpeg,image/png,image/webp";

function uploadMedia(
  file: File,
  headers: Record<string, string>,
  onProgress: (progress: number) => void,
): Promise<{ items?: MediaItem[] }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/admin/media/upload");
    request.responseType = "json";
    request.timeout = 120_000;
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.upload.onload = () => onProgress(100);
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response?.ok)
        resolve(request.response);
      else
        reject(
          new Error(request.response?.message || "O servidor recusou o envio."),
        );
    };
    request.onerror = () =>
      reject(new Error("Falha de conexão. Tente novamente."));
    request.ontimeout = () =>
      reject(
        new Error(
          "O processamento demorou demais. Confira a biblioteca antes de reenviar.",
        ),
      );
    request.send(file);
  });
}

function UploadPreview({ file }: { file: File }) {
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!acceptedImages.split(",").includes(file.type)) return;
    const objectUrl = URL.createObjectURL(file);
    setPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return (
    <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-sand">
      {preview && (
        <Image
          alt=""
          className="object-contain"
          fill
          sizes="56px"
          src={preview}
          unoptimized
        />
      )}
    </div>
  );
}

function MediaDropZone({
  label,
  disabled,
  multiple,
  onFiles,
}: {
  label: string;
  disabled: boolean;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  return (
    <fieldset
      className={`grid gap-3 rounded-xl border border-dashed p-4 sm:flex sm:items-center sm:justify-between ${dragging && !disabled ? "border-brand bg-brand/10" : "border-brand/25 bg-surface"}`}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        depth.current = 0;
        if (!disabled) onFiles(Array.from(event.dataTransfer.files));
      }}
      aria-label={label}
    >
      <span className="text-sm text-muted">
        Arraste ${multiple ? "as imagens" : "uma imagem"} para cá.
      </span>
      <input
        accept={acceptedImages}
        aria-label={label}
        disabled={disabled}
        hidden
        multiple={multiple}
        onChange={(event) => {
          onFiles(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
        ref={input}
        type="file"
      />
      <button
        className="button-secondary shrink-0"
        disabled={disabled}
        onClick={() => input.current?.click()}
        type="button"
      >
        <span aria-hidden="true">↑</span> {label}
      </button>
    </fieldset>
  );
}

async function responseMessage(response: Response): Promise<string> {
  const payload = (await response.json().catch(() => null)) as {
    message?: string;
  } | null;
  return payload?.message ?? "A operação não foi concluída.";
}

export function MediaManager(props: MediaManagerProps) {
  const router = useRouter();
  const mediaFieldId = useId();
  const [altText, setAltText] = useState(`Imagem de ${props.subjectName}`);
  const [artistRole, setArtistRole] = useState<"profile" | "presentation">(
    "profile",
  );
  const [statuses, setStatuses] = useState<UploadStatus[]>([]);
  const operationInProgress = useRef(false);
  const [busy, setBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const [gallery, setGallery] = useState<{
    initial: MediaManagerProps["items"];
    updated: MediaItem[];
  }>();
  const items =
    gallery?.initial === props.items ? gallery.updated : props.items;
  const productItems = items.filter(
    (item): item is ProductMediaItem => "linked" in item,
  );
  const unlinked = productItems.filter((item) => !item.linked);
  const selected = unlinked.filter((item) =>
    selectedIds.includes(item.assetId),
  );
  const linked = productItems.filter((item) => item.linked);
  const canAssociate = props.target === "product" && props.canAssociate;

  function beginOperation() {
    if (operationInProgress.current) return false;
    operationInProgress.current = true;
    setBusy(true);
    setFeedback(undefined);
    return true;
  }

  function endOperation() {
    operationInProgress.current = false;
    setBusy(false);
  }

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
    files: File[],
    role: ArtistImageRole = artistRole,
  ) {
    if (!files.length) return;
    const alternative = altText.trim();
    if (!alternative) {
      setFeedback({
        error: true,
        text: "Preencha o texto alternativo antes de enviar a imagem.",
      });
      return;
    }
    const maxFiles = props.target === "product" ? MEDIA_MAX_PRODUCT_IMAGES : 1;
    if (files.length > maxFiles) {
      setFeedback({
        error: true,
        text: `Selecione até ${maxFiles} ${maxFiles === 1 ? "imagem" : "imagens"} por envio.`,
      });
      return;
    }
    if (!beginOperation()) return;
    const batch = files.map((file) => ({
      file,
      id: crypto.randomUUID(),
      state: "queued" as const,
      progress: 0,
    }));
    setStatuses(batch);
    const mark = (id: string, changes: Partial<UploadStatus>) =>
      setStatuses((current) =>
        current.map((entry) =>
          entry.id === id ? { ...entry, ...changes } : entry,
        ),
      );
    let refreshed = false;
    let readyCount = productItems.length;
    try {
      for (const entry of batch) {
        mark(entry.id, { state: "uploading" });
        try {
          const response = await uploadMedia(
            entry.file,
            {
              "Content-Type": entry.file.type || "application/octet-stream",
              "X-Media-Target": props.target,
              "X-Target-Id": props.targetId,
              "X-File-Name": encodeURIComponent(entry.file.name),
              "X-Alt-Text": encodeURIComponent(alternative),
              "X-Idempotency-Key": entry.id,
              "X-Is-Primary":
                props.target === "product" && readyCount === 0
                  ? "true"
                  : "false",
              ...(props.target === "artist"
                ? { "X-Artist-Image-Role": role }
                : {}),
            },
            (progress) =>
              mark(entry.id, {
                progress,
                state: progress >= 100 ? "processing" : "uploading",
              }),
          );
          if (response.items)
            setGallery({ initial: props.items, updated: response.items });
          readyCount++;
          refreshed = true;
          mark(entry.id, { state: "complete", progress: 100 });
        } catch (error) {
          mark(entry.id, {
            state: "failed",
            message:
              error instanceof Error
                ? error.message
                : "Não foi possível concluir o envio.",
          });
        }
      }
    } finally {
      endOperation();
      if (refreshed) router.refresh();
    }
  }

  async function mutate(
    assetId: string,
    method: "PATCH" | "DELETE",
    successMessage: string,
    body?: Record<string, unknown>,
    affectedIds: string[] = [],
  ) {
    if (!beginOperation()) return;
    try {
      const response = await fetch(`/api/admin/media/${assetId}`, {
        method,
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      if (props.target === "product" && method === "PATCH") {
        const { items: updated } = (await response.json()) as {
          items: ProductMediaItem[];
        };
        setGallery({ initial: props.items, updated });
        setSelectedIds((current) =>
          current.filter((id) => !affectedIds.includes(id)),
        );
      }
      setFeedback({ error: false, text: successMessage });
    } catch (error) {
      setFeedback({
        error: true,
        text:
          error instanceof Error &&
          error.name !== "TimeoutError" &&
          !(error instanceof TypeError)
            ? error.message
            : "Não foi possível confirmar a alteração. Confira a galeria e tente novamente se necessário.",
      });
    } finally {
      router.refresh();
      endOperation();
    }
  }

  function associate(assetIds: string[], association: "attach" | "detach") {
    const [assetId, ...additionalAssetIds] = assetIds;
    if (!canAssociate || !assetId) return;
    const message =
      association === "detach"
        ? "Foto desvinculada da galeria e preservada na biblioteca."
        : assetIds.length === 1
          ? "Foto vinculada à galeria."
          : `${assetIds.length} fotos vinculadas à galeria.`;
    void mutate(
      assetId,
      "PATCH",
      message,
      { association, productId: props.targetId, additionalAssetIds },
      assetIds,
    );
  }

  return (
    <div className="grid gap-5">
      {props.target === "product" && (
        <p className="text-sm leading-6 text-muted">
          {productItems.length} {productItems.length === 1 ? "foto" : "fotos"} ·{" "}
          {linked.length} na galeria.
        </p>
      )}
      <div className="grid gap-3 rounded-xl border border-brand/10 bg-background p-4">
        <label
          className="grid gap-2 text-sm font-bold"
          htmlFor={`${mediaFieldId}-alt`}
        >
          Texto alternativo
          <input
            className="rounded-xl border border-border bg-surface px-3 py-2 font-normal"
            id={`${mediaFieldId}-alt`}
            maxLength={300}
            onChange={(event) => setAltText(event.target.value)}
            value={altText}
          />
        </label>
        {props.target === "artist" ? (
          <label
            className="grid gap-2 text-sm font-bold"
            htmlFor={`${mediaFieldId}-role`}
          >
            Uso da imagem
            <select
              className="rounded-xl border border-border bg-surface px-3 py-2 font-normal"
              id={`${mediaFieldId}-role`}
              onChange={(event) =>
                setArtistRole(event.target.value as "profile" | "presentation")
              }
              disabled={busy}
              value={artistRole}
            >
              <option value="profile">Perfil</option>
              <option value="presentation">Apresentação</option>
            </select>
          </label>
        ) : null}
        <MediaDropZone
          disabled={busy}
          label={
            props.target === "product"
              ? "Selecionar imagens"
              : "Selecionar fotografia"
          }
          multiple={props.target === "product"}
          onFiles={(files) => void uploadFiles(files)}
        />
        {props.target === "artist" && (
          <div className="grid gap-2 border-t border-brand/10 pt-3">
            <MediaDropZone
              disabled={busy || !props.logoReady}
              label={
                items.some((item) => "role" in item && item.role === "logo")
                  ? "Substituir logo"
                  : "Selecionar logo"
              }
              onFiles={(files) => void uploadFiles(files, "logo")}
            />
            {!props.logoReady && (
              <p className="text-xs text-muted">
                O envio de logo ainda não está disponível neste ambiente.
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
              className="flex min-w-0 gap-3 rounded-lg border border-brand/10 bg-background p-3"
              key={status.id}
            >
              <UploadPreview file={status.file} />
              <div className="grid min-w-0 flex-1 gap-1">
                <strong className="break-all">{status.file.name}</strong>
                <span
                  className={
                    status.state === "failed" ? "text-error" : "text-muted"
                  }
                >
                  {uploadLabels[status.state]}
                  {status.message && ` — ${status.message}`}
                </span>
                {status.state === "uploading" && (
                  <progress
                    aria-label={`Envio de ${status.file.name}`}
                    className="h-2 w-full accent-brand"
                    max={100}
                    value={status.progress}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {feedback && (
        <p
          className={`sticky top-2 z-10 rounded-xl border bg-surface p-3 text-sm ${feedback.error ? "border-error/30 text-error" : "border-brand/20 text-brand"}`}
          role={feedback.error ? "alert" : "status"}
        >
          {feedback.text}
        </p>
      )}
      {canAssociate && unlinked.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            className="button-secondary"
            disabled={busy}
            onClick={() =>
              setSelectedIds(
                selected.length === unlinked.length
                  ? []
                  : unlinked.map((item) => item.assetId),
              )
            }
            type="button"
          >
            {selected.length === unlinked.length
              ? "Limpar seleção"
              : "Selecionar todas as fotos privadas"}
          </button>
          <button
            className="button-primary"
            disabled={busy || !selected.length}
            onClick={() =>
              associate(
                selected.map((item) => item.assetId),
                "attach",
              )
            }
            type="button"
          >
            Vincular selecionadas ({selected.length})
          </button>
        </div>
      )}

      {items.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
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
                <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                  {"role" in item ? (
                    <span className="rounded-full border border-brand/20 bg-brand/5 px-2 py-1 text-brand">
                      {artistRoleLabels[item.role]}
                    </span>
                  ) : (
                    <>
                      {item.linked && item.isPrimary && (
                        <span className="rounded-full bg-brand px-2 py-1 text-white">
                          Capa
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-1 ${item.linked ? "border-success/25 text-success" : "border-border bg-surface text-muted"}`}
                      >
                        {item.linked
                          ? `Galeria · ${linked.indexOf(item) + 1}`
                          : "Privada"}
                      </span>
                      {props.target === "product" &&
                        item.imageId &&
                        props.variationLabelsByImageId?.[item.imageId]?.map(
                          (variation) => (
                            <span
                              key={variation}
                              className="rounded-full border border-brand/20 bg-brand/5 px-2 py-1 text-brand"
                            >
                              Variação · {variation}
                            </span>
                          ),
                        )}
                    </>
                  )}
                </div>
                {props.target === "product" &&
                "linked" in item &&
                item.linked ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="button-secondary"
                      disabled={busy || linked[0]?.assetId === item.assetId}
                      onClick={() =>
                        void mutate(
                          item.assetId,
                          "PATCH",
                          "Ordem da galeria atualizada.",
                          { direction: "up" },
                        )
                      }
                      type="button"
                    >
                      Subir
                    </button>
                    <button
                      className="button-secondary"
                      disabled={busy || linked.at(-1)?.assetId === item.assetId}
                      onClick={() =>
                        void mutate(
                          item.assetId,
                          "PATCH",
                          "Ordem da galeria atualizada.",
                          {
                            direction: "down",
                          },
                        )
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
                          void mutate(
                            item.assetId,
                            "PATCH",
                            "Capa da galeria atualizada.",
                            {
                              makePrimary: true,
                            },
                          )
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
                        void mutate(
                          item.assetId,
                          "PATCH",
                          "Texto alternativo atualizado.",
                          {
                            altText: nextAlt,
                          },
                        );
                      }
                    }}
                    type="button"
                  >
                    Editar texto alternativo
                  </button>
                ) : null}
                {canAssociate && "linked" in item && !item.linked && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      aria-label={`Selecionar foto: ${item.altText}`}
                      checked={selectedIds.includes(item.assetId)}
                      disabled={busy}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelectedIds((current) =>
                          checked
                            ? [...current, item.assetId]
                            : current.filter((id) => id !== item.assetId),
                        );
                      }}
                      type="checkbox"
                    />
                    Incluir na seleção
                  </label>
                )}
                {props.target === "product" && "linked" in item ? (
                  <button
                    className="button-secondary"
                    disabled={busy || !canAssociate}
                    onClick={() =>
                      associate(
                        [item.assetId],
                        item.linked ? "detach" : "attach",
                      )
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
                        void mutate(
                          item.assetId,
                          "DELETE",
                          "Vínculo de imagem removido.",
                        );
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
