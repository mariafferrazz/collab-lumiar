import "server-only";

import { createHash } from "node:crypto";
import type { TikTokListingSettings } from "@/db/schema/tiktok-shop-catalog";
import {
  buildListingPreview,
  categoryAttributes,
  channelPrices,
  isRecord,
  type ListingPhoto,
  matchRemoteSkus,
  remoteId,
  remoteList,
  TikTokCatalogError,
} from "./catalog-model";
import type { createTikTokCatalogStore } from "./catalog-store";
import { type createTikTokShopClient, TikTokShopError } from "./client";
import type { TikTokShopOperation } from "./operations";

type Store = Pick<
  ReturnType<typeof createTikTokCatalogStore>,
  | "source"
  | "state"
  | "save"
  | "link"
  | "claim"
  | "markSubmitted"
  | "releasePreparation"
  | "releaseRejectedSubmission"
  | "recordReceipt"
>;
type Provider = ReturnType<typeof createTikTokShopClient>;

function remoteOptions(
  data: unknown,
  key: string,
  nameKey: string,
  eligible: (item: Record<string, unknown>) => boolean,
) {
  return remoteList(data, key).flatMap((item) => {
    const name = item[nameKey];
    return remoteId(item.id) && typeof name === "string" && eligible(item)
      ? [{ id: item.id, name }]
      : [];
  });
}

export function createTikTokCatalogService(options: {
  store: Store;
  provider: Provider;
  accessToken: string;
  shopCipher: string;
  publishEnabled: boolean;
  photoBytes(photo: ListingPhoto): Promise<Uint8Array>;
}) {
  const { store, provider, accessToken, shopCipher } = options;
  function request(
    operation: TikTokShopOperation,
    params?: Record<string, string>,
    body?: Record<string, unknown> | FormData,
  ) {
    return provider.request(operation, {
      accessToken,
      params,
      body,
      query:
        operation === "uploadProductImage"
          ? undefined
          : {
              shop_cipher: shopCipher,
              ...(operation === "getCategories"
                ? { locale: "pt-BR", category_version: "v1" }
                : {}),
              ...(operation === "searchProducts" ? { page_size: 20 } : {}),
            },
    });
  }
  const categories = async () => {
    const { data } = await request("getCategories");
    return remoteOptions(
      data,
      "categories",
      "local_name",
      (item) =>
        item.is_leaf === true &&
        Array.isArray(item.permission_statuses) &&
        item.permission_statuses.includes("AVAILABLE"),
    );
  };
  const warehouses = async () => {
    const { data } = await request("getWarehouses");
    return remoteOptions(
      data,
      "warehouses",
      "name",
      (item) =>
        item.effect_status === "ENABLED" &&
        item.type === "SALES_WAREHOUSE" &&
        item.sub_type === "DOMESTIC_WAREHOUSE",
    );
  };
  async function requirements(categoryId: string) {
    const params = { category_id: categoryId };
    const [attributes, rules] = await Promise.all([
      request("getCategoryAttributes", params),
      request("getCategoryRules", params),
    ]);
    if (!isRecord(rules.data))
      throw new TikTokCatalogError(
        "O TikTok retornou regras inválidas para a categoria.",
      );
    const { product_certifications, size_chart } = rules.data;
    const issues: string[] = [];
    if (
      Array.isArray(product_certifications) &&
      product_certifications.some(
        (item: unknown) => isRecord(item) && item.is_required === true,
      )
    ) {
      issues.push(
        "Esta categoria exige certificação. Use o Seller Center para incluir os documentos e vincule o anúncio existente.",
      );
    }
    if (isRecord(size_chart) && size_chart.is_required === true) {
      issues.push(
        "Esta categoria exige tabela de medidas. Use o Seller Center para incluí-la e vincule o anúncio existente.",
      );
    }
    return {
      attributes: categoryAttributes(attributes.data).sort((a, b) =>
        a.id.localeCompare(b.id),
      ),
      issues,
    };
  }
  async function externalListing(id: string) {
    if (!remoteId(id))
      throw new TikTokCatalogError("Informe o ID do anúncio no TikTok Shop.");
    const { data } = await request("getProduct", { product_id: id });
    if (!isRecord(data) || data.id !== id)
      throw new TikTokCatalogError(
        "O anúncio não foi identificado na loja conectada.",
      );
    return {
      id,
      title: typeof data.title === "string" ? data.title : id,
      status: data.status,
      externalReference:
        typeof data.external_product_id === "string"
          ? data.external_product_id
          : undefined,
      skus: remoteList(data, "skus"),
    };
  }

  function priceReview(
    local: Awaited<ReturnType<Store["source"]>>,
    state: Awaited<ReturnType<Store["state"]>>,
  ) {
    const errors: string[] = [];
    const prices = channelPrices(
      local.source,
      state.draft?.settings ?? {
        warehouseId: "",
        variations: [],
        productAttributes: {},
      },
      errors,
    );
    const skuPrices = prices.flatMap(({ variation, price }) => {
      const sku = state.mappedSkus.find(
        (item) => item.variationId === variation.id,
      );
      return sku && price
        ? [
            {
              id: sku.externalSkuId,
              price: { currency: "BRL", amount: (price / 100).toFixed(2) },
            },
          ]
        : [];
    });
    if (
      !local.available ||
      !state.link ||
      !skuPrices.length ||
      skuPrices.length !== prices.length ||
      skuPrices.length !== state.mappedSkus.length
    ) {
      errors.push("Confirme os vínculos e preços de todos os SKUs ativos.");
    }
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          product: local.source.productId,
          listing: state.link?.externalProductId,
          revision: state.draft?.revision,
          skuPrices,
        }),
      )
      .digest("hex");
    return { prices, skuPrices, fingerprint, errors };
  }

  async function overview(productId: string) {
    const [local, state] = await Promise.all([
      store.source(productId),
      store.state(productId),
    ]);
    return { local, state, priceReview: priceReview(local, state) };
  }

  async function workspace(
    productId: string,
    selectedCategory?: string,
    snapshot?: Awaited<ReturnType<typeof overview>>,
  ) {
    const [{ local, state, priceReview }, categoryOptions, warehouseOptions] =
      await Promise.all([
        snapshot ?? overview(productId),
        categories(),
        warehouses(),
      ]);
    const categoryId =
      selectedCategory ?? state.draft?.externalCategoryId ?? "";
    const category = categoryOptions.find(({ id }) => id === categoryId);
    const { attributes, issues } = category
      ? await requirements(category.id)
      : { attributes: [], issues: [] };
    const draft =
      state.draft?.externalCategoryId === categoryId ? state.draft : undefined;
    const preview = draft
      ? buildListingPreview({
          ...local,
          settings: draft.settings,
          categoryId,
          categoryAvailable: Boolean(category),
          warehouseAvailable: warehouseOptions.some(
            ({ id }) => id === draft.settings.warehouseId,
          ),
          attributes,
          additionalRequirements: local.available
            ? issues
            : [
                ...issues,
                "O produto e o artista precisam estar ativos para publicar.",
              ],
          revision: draft.revision,
        })
      : undefined;
    return {
      ...local,
      ...state,
      category,
      categoryOptions,
      warehouseOptions,
      attributes,
      preview,
      priceReview,
    };
  }

  return {
    overview,
    workspace,
    async lookup(id: string) {
      const listing = await externalListing(id);
      return {
        id,
        title: listing.title,
        skus: listing.skus.flatMap((sku) =>
          remoteId(sku.id)
            ? [
                {
                  id: sku.id,
                  sellerSku:
                    typeof sku.seller_sku === "string" ? sku.seller_sku : "",
                },
              ]
            : [],
        ),
      };
    },

    async save(
      productId: string,
      categoryId: string,
      readSettings: (context: Awaited<ReturnType<typeof workspace>>) => {
        settings: TikTokListingSettings;
        revision: number;
      },
    ) {
      if (!remoteId(categoryId))
        throw new TikTokCatalogError("Selecione a categoria do anúncio.");
      const context = await workspace(productId, categoryId);
      if (!context.category)
        throw new TikTokCatalogError("Escolha uma categoria final autorizada.");
      const { settings, revision } = readSettings(context);
      await store.save(productId, categoryId, settings, revision);
    },

    async attach(
      productId: string,
      externalProductId: string,
      explicit: Readonly<Record<string, string>>,
    ) {
      const [local, listing] = await Promise.all([
        store.source(productId),
        externalListing(externalProductId),
      ]);
      const skus = matchRemoteSkus(
        local.source.variations,
        listing.skus,
        explicit,
      );
      await store.link(productId, { ...listing, skus });
    },

    async updatePrices(productId: string, confirmation: string) {
      if (!options.publishEnabled)
        throw new TikTokCatalogError(
          "As alterações do anúncio TikTok Shop estão desativadas.",
        );
      const [local, state] = await Promise.all([
        store.source(productId),
        store.state(productId),
      ]);
      const review = priceReview(local, state);
      if (
        !state.link ||
        review.errors.length ||
        review.fingerprint !== confirmation
      ) {
        throw new TikTokCatalogError(
          "Revise os vínculos e os preços atualizados antes de enviar.",
        );
      }
      const listing = await externalListing(state.link.externalProductId);
      if (
        listing.status !== "ACTIVATE" ||
        listing.skus.length !== review.skuPrices.length ||
        review.skuPrices.some(
          (price) => !listing.skus.some((sku) => sku.id === price.id),
        )
      ) {
        throw new TikTokCatalogError(
          "O anúncio precisa estar ativo e ter os mesmos SKUs do vínculo.",
        );
      }
      await request(
        "updatePrice",
        { product_id: listing.id },
        { skus: review.skuPrices },
      );
    },

    async publish(productId: string, confirmation: string) {
      if (!options.publishEnabled)
        throw new TikTokCatalogError(
          "A publicação TikTok Shop está desativada.",
        );
      const current = await workspace(productId);
      const { draft, preview, source } = current;
      if (!draft || !preview || preview.fingerprint !== confirmation) {
        throw new TikTokCatalogError(
          "O catálogo mudou. Revise a prévia antes de publicar.",
        );
      }
      if (preview.errors.length)
        throw new TikTokCatalogError(
          "Corrija as pendências da prévia antes de publicar.",
        );
      const key = await store.claim(productId, draft.revision);
      let submitted = false;
      try {
        for (let offset = 0; offset < source.variations.length; offset += 20) {
          const sellerSkus = source.variations
            .slice(offset, offset + 20)
            .map(({ sku }) => sku);
          const { data } = await request("searchProducts", undefined, {
            status: "ALL",
            seller_skus: sellerSkus,
          });
          if (remoteList(data, "products").length) {
            throw new TikTokCatalogError(
              "Já existe um anúncio com um desses SKUs. Consulte e vincule o anúncio existente.",
            );
          }
        }
        const mainImages: { uri: string }[] = [];
        for (const photo of source.photos) {
          const bytes = await options.photoBytes(photo);
          const form = new FormData();
          form.set(
            "data",
            new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }),
            "produto.jpg",
          );
          form.set("use_case", "MAIN_IMAGE");
          const { data } = await request("uploadProductImage", undefined, form);
          if (
            !isRecord(data) ||
            typeof data.uri !== "string" ||
            !data.uri.trim()
          ) {
            throw new TikTokCatalogError(
              "O TikTok não retornou o identificador da imagem.",
            );
          }
          mainImages.push({ uri: data.uri });
        }
        const listing = { ...preview.payload, main_images: mainImages };
        const { data: check } = await request(
          "checkProductListing",
          undefined,
          listing,
        );
        if (!isRecord(check) || check.check_result !== "PASS") {
          const codes =
            isRecord(check) && Array.isArray(check.fail_reasons)
              ? check.fail_reasons
                  .flatMap((row: unknown) =>
                    isRecord(row) && Number.isSafeInteger(row.code)
                      ? [row.code]
                      : [],
                  )
                  .slice(0, 8)
              : [];
          throw new TikTokCatalogError(
            codes.length
              ? `O TikTok recusou a validação do anúncio. Códigos: ${codes.join(", ")}.`
              : "O TikTok não aprovou a validação do anúncio.",
          );
        }
        await store.markSubmitted(productId, key);
        submitted = true;
        const { data } = await request("createProduct", undefined, {
          ...listing,
          save_mode: "LISTING",
          idempotency_key: key,
          external_product_id: productId,
        }).catch(async (error: unknown) => {
          if (
            error instanceof TikTokShopError &&
            (error.kind === "authentication" || error.details.code === 106001)
          ) {
            await store.releaseRejectedSubmission(productId, key);
            submitted = false;
            throw new TikTokCatalogError(
              "O TikTok recusou as credenciais. Revise a conexão e tente novamente.",
            );
          }
          throw error;
        });
        if (!isRecord(data) || !remoteId(data.product_id)) return "pending";
        await store.recordReceipt(productId, key, data.product_id);
        const skus = matchRemoteSkus(
          source.variations,
          remoteList(data, "skus"),
        );
        await store.link(productId, {
          id: data.product_id,
          externalReference: productId,
          skus,
        });
        return "submitted";
      } catch (error) {
        if (submitted) return "pending";
        await store.releasePreparation(productId, key);
        throw error;
      }
    },
  };
}
