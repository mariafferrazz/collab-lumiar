import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  createVariationAction,
  saveProductFinancialPricingAction,
  saveSimpleProductSkuAction,
  setProductStatusAction,
  updateStockAction,
  updateVariationAction,
  upsertShippingProfileAction,
  validateProductPricingScenarioAction,
} from "@/app/admin/actions";
import { AdminMutationForm } from "@/components/admin/admin-form";
import {
  AdminBreadcrumbs,
  AdminEmptyState,
  AdminHeaderLink,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { ProductFinancialPricingForm } from "@/components/admin/financial-forms";
import { MediaManager } from "@/components/admin/media-manager";
import {
  ShippingProfileForm,
  SimpleProductSkuForm,
  StockAdjustmentForm,
  VariationForm,
} from "@/components/admin/product-dependent-forms";
import { isUuid } from "@/lib/admin/validation";
import { readSimpleProductMode } from "@/lib/catalog/product-mode";
import {
  CURRENT_PRICING_VERSION,
  calculateCollabArtistShare,
} from "@/lib/financial/calculation";
import { formatPrice } from "@/lib/format";
import { adminCatalog } from "@/lib/server/admin/catalog";
import { readCatalogReview } from "@/lib/server/admin/catalog-review";
import { requireAdminSession } from "@/lib/server/auth-session";
import { financialService } from "@/lib/server/financial/service";
import { listAdminProductMedia } from "@/lib/server/media/repository";

export const instant = false;

export const metadata: Metadata = {
  title: "Detalhes do produto — Administração",
};

export default async function ProductDetailPage({
  params,
  searchParams,
}: PageProps<"/admin/produtos/[id]">) {
  await requireAdminSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [detail, policies, rules, pricing, scenarios, media, review, query] =
    await Promise.all([
      adminCatalog.product(id),
      financialService.policies(),
      financialService.rules(),
      financialService.productPricing(id),
      financialService.productScenarios(id),
      listAdminProductMedia(id),
      readCatalogReview(id),
      searchParams,
    ]);
  if (!detail) notFound();
  const { product } = detail;
  const simple = Boolean(readSimpleProductMode(product.characteristics));
  const unit = simple
    ? detail.variations.find(({ isActive }) => isActive)
    : undefined;
  const unitShipping =
    unit &&
    detail.variationShippingProfiles.find(
      ({ variationId }) => variationId === unit.id,
    );
  const unitCost =
    unit && pricing.find(({ cost }) => cost.variationId === unit.id)?.cost;
  const fromReference = query.referencia === "local";
  const canAssociate = product.publicationStatus !== "published";
  const variationLabelsByImageId: Record<string, string[]> = {};
  for (const variation of detail.variations) {
    const { productImageId } = variation.characteristics;
    if (typeof productImageId === "string") {
      const option =
        variation.characteristics.Tipo ?? variation.characteristics.Essência;
      variationLabelsByImageId[productImageId] ??= [];
      const label = typeof option === "string" ? option : variation.sku;
      if (!variationLabelsByImageId[productImageId].includes(label))
        variationLabelsByImageId[productImageId].push(label);
    }
  }
  const variationImages = media.items.flatMap((item) =>
    item.imageId
      ? [
          {
            id: item.imageId,
            alt: item.altText,
            linked: item.linked,
            src: `/media/admin/${item.assetId}/admin_thumbnail`,
          },
        ]
      : [],
  );
  const approvedPolicies = policies.filter(
    (policy) => policy.status === "approved",
  );
  const approvedRules = rules.filter((rule) => rule.status === "approved");
  const productCost = pricing.find((item) => item.cost.productId === id)?.cost;
  const galleryCover = media.items.find(
    (item) => item.isPrimary && item.linked,
  );
  const storefrontPhoto = variationImages.find(
    (image) => image.id === galleryCover?.imageId,
  );
  function savedScenario(costId: string | undefined) {
    return scenarios.find(
      ({ scenario }) =>
        scenario.costId === costId &&
        scenario.calculationVersion === CURRENT_PRICING_VERSION,
    )?.scenario;
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Produtos", href: "/admin/produtos" },
          { label: product.name },
        ]}
      />
      <AdminPageHeader
        action={
          <>
            <AdminHeaderLink
              href={`/admin/produtos/${id}/preview`}
              icon="preview"
            >
              Prévia
            </AdminHeaderLink>
            <AdminHeaderLink
              href={`/admin/tiktok-shop/catalogo/${id}`}
              icon="forward"
            >
              TikTok Shop
            </AdminHeaderLink>
            <AdminHeaderLink
              href={`/admin/produtos/${id}/editar`}
              icon="edit"
              primary
            >
              Editar
            </AdminHeaderLink>
          </>
        }
        meta={`${product.artistName} · ${product.priceInCents > 0 ? formatPrice(product.priceInCents) : "Preço a definir"}`}
        title={product.name}
      />

      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-brand/12 bg-surface p-5">
        <AdminStatusBadge status={product.publicationStatus} />
        {product.publicationStatus !== "published" ? (
          <AdminMutationForm
            action={setProductStatusAction}
            confirmMessage="Publicar na vitrine? Confira a categoria, a descrição e a imagem principal. Preço, SKU e embalagem podem ser completados depois."
            fields={{ id, status: "published" }}
            label="Publicar"
            tone="primary"
          />
        ) : (
          <AdminMutationForm
            action={setProductStatusAction}
            confirmMessage="Mover este produto publicado para rascunho?"
            fields={{ id, status: "draft" }}
            label="Voltar a rascunho"
          />
        )}
        {product.publicationStatus !== "archived" ? (
          <AdminMutationForm
            action={setProductStatusAction}
            confirmMessage="Arquivar este produto?"
            fields={{ id, status: "archived" }}
            label="Arquivar"
            tone="danger"
          />
        ) : null}
      </section>

      <nav aria-label="Seções do produto" className="flex flex-wrap gap-2">
        <Link className="button-secondary" href="#imagens">
          Imagens
        </Link>
        {simple ? (
          <Link className="button-secondary" href="#sku-estoque">
            SKU e estoque
          </Link>
        ) : (
          <>
            <Link className="button-secondary" href="#variacoes">
              Variações
            </Link>
            <Link className="button-secondary" href="/admin/estoque">
              Estoque
            </Link>
          </>
        )}
        <Link className="button-secondary" href="#financeiro">
          Financeiro
        </Link>
        <Link className="button-secondary" href="#logistica">
          Logística
        </Link>
      </nav>

      {review && (
        <section
          className="grid gap-4 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
          aria-labelledby="catalog-review"
        >
          <h2 className="font-display text-3xl text-brand" id="catalog-review">
            Referência local e revisão editorial
          </h2>
          {review.alerts.length > 0 && (
            <ul className="list-disc space-y-2 pl-5 text-sm text-muted">
              {review.alerts.map((alert) => (
                <li key={alert}>{alert}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Link
              className="button-secondary"
              href={`/admin/produtos/${id}/preview?referencia=local`}
            >
              Ver referência completa
            </Link>
            <Link
              className="button-secondary"
              href={`/admin/produtos/${id}/editar?referencia=local`}
            >
              Editar com dados da referência
            </Link>
            {!simple && (
              <Link
                className="button-secondary"
                href={`/admin/produtos/${id}?referencia=local#variacoes`}
              >
                Carregar opções da referência
              </Link>
            )}
          </div>
        </section>
      )}

      <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
        <h2 className="font-display text-3xl text-brand">
          Revisão para publicação
        </h2>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ReviewItem
            label="Descrição"
            ready={Boolean(product.description?.trim())}
          />
          <ReviewItem
            label="Material e técnica"
            ready={Boolean(
              product.material?.trim() && product.productionTechnique?.trim(),
            )}
          />
          <ReviewItem label="Categoria" ready={detail.categories.length > 0} />
          <ReviewItem
            label={simple ? "SKU para vendas" : "Opção exibida primeiro"}
            optional
            ready={detail.variations.some(
              (variation) => variation.isActive && variation.isDefault,
            )}
          />
          <ReviewItem
            label="Imagem principal"
            ready={media.items.some((image) => image.isPrimary && image.linked)}
          />
          <ReviewItem
            label="Logística"
            ready={Boolean(unitShipping ?? detail.shippingProfile)}
            optional
          />
        </div>
      </section>

      <section
        id="financeiro"
        className="scroll-mt-6 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
      >
        <h2 className="font-display text-3xl text-brand">
          Precificação e repasses
        </h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          O custo do artista permanece separado do adicional comercial, dos
          encargos e do frete. Nenhum valor é tratado como venda ou saldo
          disponível.
        </p>
        <div className="mt-6">
          <ProductFinancialPricingForm
            action={saveProductFinancialPricingAction}
            artistCostInCents={productCost?.artistCostInCents}
            policies={approvedPolicies}
            productId={id}
            rules={approvedRules}
            savedPolicyId={productCost?.policyId}
            savedScenario={savedScenario(productCost?.id)}
            targetLabel="Preço principal do produto"
          />
        </div>
        {unit && (unitCost || unit.specificPriceInCents !== null) && (
          <div className="mt-6 border-t border-brand/10 pt-6">
            <ProductFinancialPricingForm
              action={saveProductFinancialPricingAction}
              artistCostInCents={unitCost?.artistCostInCents}
              policies={approvedPolicies}
              rules={approvedRules}
              savedPolicyId={unitCost?.policyId}
              savedScenario={savedScenario(unitCost?.id)}
              targetLabel="Preço específico já cadastrado para este SKU"
              variationId={unit.id}
            />
          </div>
        )}
        {scenarios.length ? (
          <div className="mt-6 grid gap-3 border-t border-brand/10 pt-6">
            {scenarios.map(({ scenario, cost }) => {
              const currentRule =
                scenario.calculationVersion === CURRENT_PRICING_VERSION;
              const price = scenario.finalMerchandisePriceInCents ?? 0;
              const artistShare = currentRule
                ? calculateCollabArtistShare(price)
                : cost.artistCostInCents;
              const management = price - artistShare;
              const grossPartyShare = Math.floor(management / 2);
              return (
                <article
                  className="rounded-xl border border-brand/10 bg-background p-4"
                  key={scenario.id}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <strong>
                        {cost.variationId ? "Variação" : "Produto"} ·{" "}
                        {scenario.paymentMethod}
                      </strong>
                      <p className="mt-1 text-xs text-muted">
                        Artista {formatPrice(artistShare)} ·{" "}
                        {currentRule ? "desenvolvedora" : "proprietária"}{" "}
                        {formatPrice(
                          currentRule
                            ? grossPartyShare
                            : cost.ownerShareInCents,
                        )}{" "}
                        · organizadora{" "}
                        {formatPrice(
                          currentRule
                            ? grossPartyShare
                            : cost.organizerShareInCents,
                        )}
                        {currentRule ? " · antes dos encargos" : ""}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Encargos{" "}
                        {scenario.expectedPaymentFeeInCents === null ||
                        scenario.expectedTaxInCents === null
                          ? "Pendente"
                          : formatPrice(
                              scenario.expectedPaymentFeeInCents +
                                scenario.expectedTaxInCents,
                            )}{" "}
                        · preço calculado{" "}
                        {formatPrice(
                          scenario.finalMerchandisePriceInCents ?? 0,
                        )}{" "}
                        · {scenario.status}
                      </p>
                    </div>
                    {scenario.status === "pending_validation" &&
                    scenario.isDefault &&
                    currentRule ? (
                      <AdminMutationForm
                        action={validateProductPricingScenarioAction}
                        confirmMessage="Validar este cenário e sincronizar o preço do catálogo? A versão financeira se tornará imutável."
                        fields={{ id: scenario.id }}
                        label="Validar preço"
                        tone="primary"
                      />
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="mt-5 rounded-xl border border-dashed border-brand/20 p-4 text-sm text-muted">
            Nenhum cenário calculado. Sem política, taxa e tributo aprovados, o
            preço definitivo permanece pendente.
          </p>
        )}
      </section>

      {simple ? (
        <section
          id="sku-estoque"
          className="scroll-mt-6 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
        >
          <h2 className="font-display text-3xl text-brand">SKU e estoque</h2>
          <div className="mt-5 grid gap-6">
            <SimpleProductSkuForm
              action={saveSimpleProductSkuAction}
              productId={id}
              unit={unit}
            />
            {unit && (
              <div className="border-t border-border pt-4">
                <p className="text-sm text-muted">
                  Saldo salvo · {unit.availableQuantity}
                </p>
                <StockAdjustmentForm
                  action={updateStockAction}
                  quantity={unit.availableQuantity}
                  updatedAt={unit.updatedAt}
                  variationId={unit.id}
                />
              </div>
            )}
          </div>
        </section>
      ) : (
        <section
          id="variacoes"
          className="scroll-mt-6 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
        >
          <h2 className="font-display text-3xl text-brand">
            Variações e preço
          </h2>
          {fromReference && review && (
            <p className="mt-2 text-sm text-muted">
              Os campos de opção foram preenchidos com a referência local. Salve
              cada variação para aplicar os dados ao rascunho.
            </p>
          )}
          <details className="mt-5 rounded-xl border border-brand/15 bg-background p-4">
            <summary className="cursor-pointer font-bold text-brand">
              + Adicionar variação
            </summary>
            <div className="mt-5">
              <VariationForm action={createVariationAction} productId={id} />
            </div>
          </details>
          {detail.variations.length ? (
            <div className="mt-4 grid gap-3">
              {detail.variations.map((variation) => {
                const { Tipo, Essência, productImageId, nomeDoBlend } =
                  variation.characteristics;
                const label = [
                  Tipo,
                  Essência,
                  variation.color,
                  variation.size,
                ].find(
                  (value): value is string =>
                    typeof value === "string" && !!value,
                );
                const attributes = [
                  variation.color,
                  variation.size,
                  nomeDoBlend,
                ].filter(
                  (value): value is string =>
                    typeof value === "string" && !!value && value !== label,
                );
                const photo =
                  variationImages.find(
                    (image) => image.id === productImageId,
                  ) ?? storefrontPhoto;
                const variationCost = pricing.find(
                  (item) => item.cost.variationId === variation.id,
                )?.cost;
                const price =
                  variation.specificPriceInCents ?? product.priceInCents;
                return (
                  <details
                    className="min-w-0 rounded-xl border border-brand/10 bg-background"
                    key={variation.id}
                  >
                    <summary className="cursor-pointer list-none rounded-xl p-3 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
                      <span className="grid min-w-0 grid-cols-[3rem_minmax(0,1fr)] items-center gap-3 md:grid-cols-[3rem_minmax(0,1fr)_auto_auto]">
                        {photo ? (
                          <Image
                            alt=""
                            className="h-12 w-12 rounded-lg bg-surface object-contain"
                            height={48}
                            src={photo.src}
                            unoptimized
                            width={48}
                          />
                        ) : (
                          <span className="grid h-12 w-12 place-items-center rounded-lg border border-dashed border-border text-muted">
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">Sem foto</span>
                          </span>
                        )}
                        <span className="grid min-w-0 gap-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <strong className="break-words text-ink">
                              {label ?? variation.sku}
                            </strong>
                            {variation.isDefault && (
                              <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs text-brand">
                                Primeira opção
                              </span>
                            )}
                            <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-muted">
                              {variation.isActive ? "Ativa" : "Inativa"}
                            </span>
                          </span>
                          <span className="break-words text-xs text-muted">
                            SKU {variation.sku}
                            {attributes.length > 0 &&
                              ` · ${attributes.join(" · ")}`}
                          </span>
                        </span>
                        <span className="col-start-2 grid gap-0.5 text-xs text-muted md:col-auto">
                          <strong className="text-sm text-ink">
                            {price > 0 ? formatPrice(price) : "Preço a definir"}
                          </strong>
                          Estoque · {variation.availableQuantity}
                        </span>
                        <span className="col-start-2 text-sm font-bold text-brand md:col-auto">
                          Editar variação ▾
                        </span>
                      </span>
                    </summary>
                    <div className="grid gap-6 border-t border-border p-4">
                      <VariationForm
                        action={updateVariationAction}
                        productId={id}
                        editorialEditable={canAssociate}
                        images={variationImages}
                        referenceCharacteristics={
                          fromReference
                            ? review?.variations.find(
                                (row) => row.id === variation.id,
                              )?.characteristics
                            : undefined
                        }
                        values={variation}
                        variationId={variation.id}
                      />
                      <div className="border-t border-brand/10 pt-5">
                        <ProductFinancialPricingForm
                          action={saveProductFinancialPricingAction}
                          artistCostInCents={variationCost?.artistCostInCents}
                          savedPolicyId={variationCost?.policyId}
                          savedScenario={savedScenario(variationCost?.id)}
                          policies={approvedPolicies}
                          rules={approvedRules}
                          targetLabel={`Precificação da variação ${variation.sku}`}
                          variationId={variation.id}
                        />
                      </div>
                      <div className="border-t border-brand/10 pt-5">
                        <p className="mb-4 text-sm text-muted">
                          Medidas específicas substituem o perfil do produto
                          para esta variação.
                        </p>
                        <ShippingProfileForm
                          action={upsertShippingProfileAction}
                          values={
                            detail.variationShippingProfiles.find(
                              (profile) => profile.variationId === variation.id,
                            ) ?? null
                          }
                          subject={`SKU ${variation.sku}`}
                          variationId={variation.id}
                        />
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          ) : (
            <AdminEmptyState
              description="Adicione uma opção disponível para configurar a venda."
              title="Nenhuma variação"
            />
          )}
        </section>
      )}

      <section
        id="imagens"
        className="scroll-mt-6 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
      >
        <h2 className="font-display text-3xl text-brand">
          Biblioteca de imagens
        </h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          {canAssociate
            ? "Vincule as fotos do rascunho e escolha a capa antes de publicar."
            : "Use Voltar a rascunho para editar os vínculos."}
        </p>
        <div className="mt-5">
          <MediaManager
            canAssociate={canAssociate}
            items={media.items}
            key={id}
            schemaReady={media.schemaReady}
            subjectName={product.name}
            target="product"
            targetId={id}
            variationLabelsByImageId={variationLabelsByImageId}
          />
        </div>
      </section>

      <section
        id="logistica"
        className="scroll-mt-6 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
      >
        <h2 className="font-display text-3xl text-brand">Logística</h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          Registre item e embalagem pronta separadamente. Nenhuma cotação do
          Melhor Envio é realizada.
        </p>
        <div className="mt-6">
          <ShippingProfileForm
            action={upsertShippingProfileAction}
            productId={unitShipping ? undefined : id}
            variationId={unitShipping?.variationId ?? undefined}
            subject={product.name}
            values={unitShipping ?? detail.shippingProfile}
          />
        </div>
      </section>
    </div>
  );
}

function ReviewItem({
  label,
  ready,
  optional = false,
}: {
  label: string;
  ready: boolean;
  optional?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 text-sm ${ready ? "border-success/20 bg-success/8 text-success" : "border-error/20 bg-error/8 text-error"}`}
    >
      <strong>{ready ? "Pronto" : optional ? "Pendente" : "Ausente"}</strong>
      <p className="mt-1 text-xs">
        {label}
        {optional ? " · recomendado" : ""}
      </p>
    </div>
  );
}
