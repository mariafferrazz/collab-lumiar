import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import {
  AdminBreadcrumbs,
  AdminLoadingState,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import type { TikTokAttributeSelections } from "@/db/schema/tiktok-shop-catalog";
import { formatPrice } from "@/lib/format";
import { requireAdminSession } from "@/lib/server/auth-session";
import { isTikTokShopAuthorizationEnabled } from "@/lib/server/tiktok-shop/authorization-settings";
import {
  localId,
  remoteId,
  type TikTokAttribute,
  TikTokCatalogError,
} from "@/lib/server/tiktok-shop/catalog-model";
import {
  getTikTokCatalog,
  isTikTokPublishingEnabled,
} from "@/lib/server/tiktok-shop/catalog-runtime";
import { submitTikTokCatalog } from "./actions";

export const metadata: Metadata = {
  title: "Catálogo TikTok Shop — Administração",
};

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    categoria?: string;
    busca?: string;
    anuncio?: string;
    mensagem?: string;
  }>;
};
const panel =
  "grid gap-4 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6";
const control =
  "w-full rounded-xl border border-brand/25 bg-surface px-3 py-2 text-sm";

function AttributeFields({
  attributes,
  group,
  values,
}: {
  attributes: TikTokAttribute[];
  group: string;
  values: TikTokAttributeSelections;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {attributes.map((attribute) => {
        const saved = values[attribute.id] ?? [];
        const ids = saved
          .filter((value) => value.startsWith("id:"))
          .map((value) => value.slice(3));
        const multiple = attribute.kind === "product" && attribute.multiple;
        return (
          <div className="grid gap-2" key={attribute.id}>
            {attribute.values.length > 0 && (
              <label className="grid gap-1 text-sm">
                {attribute.name}
                {attribute.required ? " (obrigatório)" : ""}
                <select
                  className={control}
                  name={`${group}:choice:${attribute.id}`}
                  multiple={multiple}
                  defaultValue={multiple ? ids : (ids[0] ?? "")}
                >
                  {!multiple && <option value="">Selecione</option>}
                  {attribute.values.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {attribute.custom && (
              <label className="grid gap-1 text-sm">
                {attribute.values.length
                  ? `Valor personalizado — ${attribute.name}`
                  : attribute.name}
                {!attribute.values.length && attribute.required
                  ? " (obrigatório)"
                  : ""}
                <input
                  className={control}
                  name={`${group}:custom:${attribute.id}`}
                  maxLength={attribute.kind === "sales" ? 50 : 2_000}
                  defaultValue={saved
                    .find((value) => value.startsWith("text:"))
                    ?.slice(5)}
                />
              </label>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SubmitFields({
  productId,
  intent,
}: {
  productId: string;
  intent: string;
}) {
  return (
    <>
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

async function CatalogContent({ params, searchParams }: Props) {
  await requireAdminSession();
  const { id } = await params;
  if (!localId(id)) notFound();
  const query = await searchParams;
  let content: React.ReactNode;
  let title = "Catálogo TikTok Shop";
  if (!isTikTokShopAuthorizationEnabled()) {
    content = (
      <p className={panel}>A integração TikTok Shop está desativada.</p>
    );
  } else {
    try {
      const service = await getTikTokCatalog();
      const base = await service.overview(id);
      const { source } = base.local;
      const { draft, link, mappedSkus } = base.state;
      title = source.title;
      const categoryId = remoteId(query.categoria)
        ? query.categoria
        : draft?.externalCategoryId;
      const externalId = remoteId(query.anuncio)
        ? query.anuncio
        : (draft?.submittedProductId ?? undefined);
      const [setup, lookup] = await Promise.allSettled([
        service.workspace(id, categoryId, base),
        externalId && !link ? service.lookup(externalId) : undefined,
      ]);
      const context = setup.status === "fulfilled" ? setup.value : undefined;
      const listing = lookup.status === "fulfilled" ? lookup.value : undefined;
      const canWrite = isTikTokPublishingEnabled();
      const search =
        typeof query.busca === "string" ? query.busca.trim().slice(0, 80) : "";
      const categories =
        context?.categoryOptions
          .filter(
            ({ id: category, name }) =>
              category.includes(search) ||
              name
                .toLocaleLowerCase("pt-BR")
                .includes(search.toLocaleLowerCase("pt-BR")),
          )
          .slice(0, 60) ?? [];
      const preview = context?.preview;
      const attributeLabels = new Map(
        context?.attributes.map((item) => [item.id, item]),
      );
      const labelValue = (id: string, valueId?: string, custom?: string) =>
        custom ??
        attributeLabels.get(id)?.values.find(({ id }) => id === valueId)
          ?.name ??
        valueId;
      content = (
        <>
          <section className={panel} aria-labelledby="tts-mapping">
            <h2 id="tts-mapping" className="font-display text-2xl text-brand">
              Anúncio no TikTok Shop
            </h2>
            {link ? (
              <p>
                ID vinculado <strong>{link.externalProductId}</strong>
              </p>
            ) : (
              <>
                {draft?.submissionPhase === "submitted" && (
                  <p role="status">
                    Confirme no Seller Center o anúncio deste envio. O mesmo
                    produto está bloqueado para um novo envio.
                  </p>
                )}
                <form className="flex flex-wrap items-end gap-3" method="get">
                  <label className="grid gap-1 text-sm">
                    ID do anúncio existente
                    <input
                      className={control}
                      name="anuncio"
                      inputMode="numeric"
                      required
                      defaultValue={externalId}
                    />
                  </label>
                  <button className="button-secondary" type="submit">
                    Consultar anúncio
                  </button>
                </form>
                {lookup.status === "rejected" && (
                  <p role="status">
                    O anúncio não está disponível para vincular na loja
                    conectada.
                  </p>
                )}
                {listing && (
                  <form className="grid gap-3" action={submitTikTokCatalog}>
                    <SubmitFields productId={id} intent="attach" />
                    <input
                      type="hidden"
                      name="externalProductId"
                      value={listing.id}
                    />
                    <p>
                      <strong>{listing.title}</strong> · {listing.skus.length}{" "}
                      SKUs no TikTok
                    </p>
                    {source.variations.map((variation) => (
                      <label key={variation.id} className="grid gap-1 text-sm">
                        SKU interno {variation.sku}
                        <select
                          className={control}
                          name={`remote:${variation.id}`}
                        >
                          <option value="">Combinar pelo código do SKU</option>
                          {listing.skus.map((sku) => (
                            <option key={sku.id} value={sku.id}>
                              {sku.sellerSku || "Sem código"} · {sku.id}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                    <div>
                      <button className="button-primary" type="submit">
                        Vincular anúncio existente
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </section>

          <section className={panel} aria-labelledby="tts-draft">
            <h2 id="tts-draft" className="font-display text-2xl text-brand">
              Categoria e configuração
            </h2>
            {!context ? (
              <p>
                Revise as permissões de catálogo e logística do app conectado.
              </p>
            ) : (
              <>
                <form method="get" className="flex flex-wrap items-end gap-3">
                  <label className="grid gap-1 text-sm">
                    Buscar categoria
                    <input
                      className={control}
                      name="busca"
                      defaultValue={search}
                      type="search"
                    />
                  </label>
                  <button className="button-secondary" type="submit">
                    Buscar
                  </button>
                </form>
                <form method="get" className="flex flex-wrap items-end gap-3">
                  <label className="grid gap-1 text-sm">
                    Categoria final do TikTok Shop
                    <select
                      className={control}
                      name="categoria"
                      defaultValue={categoryId ?? ""}
                      required
                    >
                      <option value="">Selecione</option>
                      {context.category &&
                        !categories.some(
                          (option) => option.id === context.category?.id,
                        ) && (
                          <option value={context.category.id}>
                            {context.category.name}
                          </option>
                        )}
                      {categories.map(({ id: optionId, name }) => (
                        <option key={optionId} value={optionId}>
                          {name} · {optionId}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="button-secondary" type="submit">
                    Carregar atributos
                  </button>
                </form>
                {context.category && (
                  <form className="grid gap-4" action={submitTikTokCatalog}>
                    <SubmitFields productId={id} intent="save" />
                    <input
                      type="hidden"
                      name="categoryId"
                      value={context.category.id}
                    />
                    <input
                      type="hidden"
                      name="revision"
                      value={draft?.revision ?? 0}
                    />
                    <label className="grid gap-1 text-sm">
                      Armazém do TikTok Shop
                      <select
                        className={control}
                        name="warehouseId"
                        defaultValue={draft?.settings.warehouseId ?? ""}
                      >
                        <option value="">Selecione</option>
                        {context.warehouseOptions.map(
                          ({ id: warehouseId, name }) => (
                            <option key={warehouseId} value={warehouseId}>
                              {name}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <AttributeFields
                      group="product"
                      attributes={context.attributes.filter(
                        ({ kind }) => kind === "product",
                      )}
                      values={
                        draft?.externalCategoryId === categoryId
                          ? draft.settings.productAttributes
                          : {}
                      }
                    />
                    {source.variations.map((variation) => {
                      const settings = draft?.settings.variations.find(
                        (item) => item.variationId === variation.id,
                      );
                      return (
                        <fieldset
                          key={variation.id}
                          className="grid gap-3 rounded-xl border border-brand/15 p-4"
                        >
                          <legend className="px-1 font-bold">
                            {variation.sku}
                          </legend>
                          <label className="grid gap-1 text-sm">
                            Preço no TikTok Shop (R$)
                            <input
                              className={control}
                              inputMode="decimal"
                              name={`price:${variation.id}`}
                              placeholder={
                                variation.financialPriceInCents
                                  ? (
                                      variation.financialPriceInCents / 100
                                    ).toFixed(2)
                                  : undefined
                              }
                              defaultValue={
                                settings?.priceInCents != null
                                  ? (settings.priceInCents / 100).toFixed(2)
                                  : undefined
                              }
                            />
                          </label>
                          <AttributeFields
                            group={`sku:${variation.id}`}
                            attributes={context.attributes.filter(
                              ({ kind }) => kind === "sales",
                            )}
                            values={
                              draft?.externalCategoryId === categoryId
                                ? (settings?.attributes ?? {})
                                : {}
                            }
                          />
                        </fieldset>
                      );
                    })}
                    <div>
                      <button className="button-primary" type="submit">
                        Salvar e revisar
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </section>

          <section className={panel} aria-labelledby="tts-preview">
            <h2 id="tts-preview" className="font-display text-2xl text-brand">
              Prévia do anúncio
            </h2>
            <p className="text-sm">
              {source.artist}
              {context?.category ? ` · ${context.category.name}` : ""}
            </p>
            <p className="whitespace-pre-line text-sm">{source.description}</p>
            {preview && preview.payload.product_attributes.length > 0 && (
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                {preview.payload.product_attributes.map(({ id, values }) => (
                  <div key={id}>
                    <dt className="font-bold">
                      {attributeLabels.get(id)?.name ?? id}
                    </dt>
                    <dd>
                      {values
                        .map((value) => labelValue(id, value.id, value.name))
                        .join(", ")}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {source.photos.map((photo) => (
                <li key={photo.assetId}>
                  <Image
                    src={`/api/admin/media/${photo.assetId}/large`}
                    alt={photo.altText}
                    width={photo.width}
                    height={photo.height}
                    unoptimized
                    className="aspect-square w-full rounded-xl object-cover"
                  />
                </li>
              ))}
            </ul>
            <dl className="grid gap-2 text-sm">
              {base.priceReview.prices.map(({ variation, price }) => {
                const remoteSku = mappedSkus.find(
                  (item) => item.variationId === variation.id,
                );
                const sales = preview?.payload.skus.find(
                  (item) => item.external_sku_id === variation.id,
                )?.sales_attributes;
                return (
                  <div key={variation.id}>
                    <dt className="font-bold">
                      {variation.sku}
                      {variation.color ? ` · ${variation.color}` : ""}
                      {variation.size ? ` · ${variation.size}` : ""}
                    </dt>
                    <dd>
                      Site {formatPrice(variation.sitePriceInCents)} · Preço
                      configurado no TikTok{" "}
                      {price ? formatPrice(price) : "Preço pendente"}
                      {remoteSku
                        ? ` · SKU externo ${remoteSku.externalSkuId}`
                        : ""}
                    </dd>
                    <dd>
                      <Link
                        className="text-link text-xs"
                        href={`/admin/estoque/${variation.id}`}
                      >
                        Estoque por canal
                      </Link>
                    </dd>
                    {sales?.length ? (
                      <dd>
                        {sales
                          .map((item) =>
                            "id" in item && item.id
                              ? `${attributeLabels.get(item.id)?.name ?? item.id}: ${labelValue(item.id, item.value_id, item.value_name)}`
                              : `${"name" in item ? item.name : "Variação"}: ${item.value_name}`,
                          )
                          .join(" · ")}
                      </dd>
                    ) : null}
                  </div>
                );
              })}
            </dl>
            {!link &&
              (!preview ? (
                <p>Salve o rascunho para validar a prévia.</p>
              ) : (
                <>
                  <p className="text-sm">
                    O anúncio é enviado para análise com estoque inicial zero.
                  </p>
                  {preview.errors.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                      {preview.errors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  )}
                  <form action={submitTikTokCatalog}>
                    <SubmitFields productId={id} intent="publish" />
                    <input
                      type="hidden"
                      name="confirmation"
                      value={preview.fingerprint}
                    />
                    <button
                      className="button-primary"
                      type="submit"
                      disabled={
                        !canWrite ||
                        !!preview.errors.length ||
                        draft?.submissionPhase === "submitted"
                      }
                    >
                      Validar no TikTok e enviar para análise
                    </button>
                  </form>
                </>
              ))}
            {link && (
              <>
                {base.priceReview.errors.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {base.priceReview.errors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                  </ul>
                )}
                <form action={submitTikTokCatalog}>
                  <SubmitFields productId={id} intent="prices" />
                  <input
                    type="hidden"
                    name="confirmation"
                    value={base.priceReview.fingerprint}
                  />
                  <button
                    className="button-secondary"
                    type="submit"
                    disabled={!canWrite || !!base.priceReview.errors.length}
                  >
                    Atualizar preços no TikTok Shop
                  </button>
                </form>
              </>
            )}
            {!canWrite && (
              <p className="text-sm">
                O envio de anúncios e preços ao TikTok Shop está desativado.
              </p>
            )}
          </section>
        </>
      );
    } catch (error) {
      content = (
        <p className={panel}>
          {error instanceof TikTokCatalogError
            ? error.message
            : "Revise a conexão do TikTok Shop e tente novamente."}
        </p>
      );
    }
  }
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "TikTok Shop", href: "/admin/tiktok-shop" },
          { label: "Anúncios", href: "/admin/tiktok-shop/catalogo" },
          { label: title },
        ]}
      />
      <AdminPageHeader
        title={title}
        eyebrow="TikTok Shop"
        description="Configure o canal de venda para este produto."
        action={
          <Link className="button-secondary" href={`/admin/produtos/${id}`}>
            Ver produto COLLAB
          </Link>
        }
      />
      {typeof query.mensagem === "string" && (
        <p className={panel} role="status">
          {query.mensagem.slice(0, 300)}
        </p>
      )}
      {content}
    </div>
  );
}

export default function TikTokCatalogPage(props: Props) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <CatalogContent {...props} />
    </Suspense>
  );
}
