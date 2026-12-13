"use server";

import { isDeepStrictEqual } from "node:util";
import { revalidatePath } from "next/cache";

import { catalogImageStorage } from "@/lib/admin/image-storage";
import { type AdminActionState, AdminOperationError } from "@/lib/admin/types";
import {
  isUuid,
  validateArtistAdminInput,
  validateCategoryAdminInput,
  validateProductAdminInput,
  validateShippingProfileAdminInput,
  validateStockAdminInput,
  validateVariationAdminInput,
} from "@/lib/admin/validation";
import {
  readArtistBiography,
  writeArtistBiography,
} from "@/lib/catalog/artist-biography";
import {
  productAttributes,
  readSimpleProductMode,
} from "@/lib/catalog/product-mode";
import {
  validateFinancialPayoutInput,
  validateFinancialReconciliationInput,
} from "@/lib/financial/operations-validation";
import {
  validateFinancialChargeRuleInput,
  validateFinancialPolicyInput,
  validateProductFinancialPricingInput,
} from "@/lib/financial/validation";
import {
  validateFiscalDocumentDraftInput,
  validateFiscalSettingsInput,
  validateFiscalSettingsReviewInput,
  validateProductFiscalProfileInput,
} from "@/lib/fiscal/validation";
import { OrderOperationError } from "@/lib/orders/types";
import { adminCatalog } from "@/lib/server/admin/catalog";
import { requireAdminSession } from "@/lib/server/auth-session";
import { financialService } from "@/lib/server/financial/service";
import { fiscalService } from "@/lib/server/fiscal";
import { orderService } from "@/lib/server/orders";

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "");
}

function validationError(result: {
  message: string;
  fieldErrors: Record<string, string[]>;
}): AdminActionState {
  return {
    status: "error",
    message: result.message,
    fieldErrors: result.fieldErrors,
  };
}

function operationError(error: unknown): AdminActionState {
  if (error instanceof AdminOperationError) {
    return { status: "error", message: error.message };
  }

  return {
    status: "error",
    message: "Não foi possível concluir a operação. Tente novamente.",
  };
}

function invalidId(message: string): AdminActionState {
  return { status: "error", message };
}

function savedChanges(
  recordLabel: string,
  fields: [label: string, before: unknown, after: unknown][],
): AdminActionState {
  const changedFields = fields
    .filter(([, before, after]) => !isDeepStrictEqual(before, after))
    .map(([label]) => label);
  return {
    status: "success",
    recordLabel,
    changedFields,
    message: changedFields.length
      ? "Alterações salvas."
      : "O cadastro permanece com os mesmos valores.",
  };
}

function refreshAdminCatalog(): void {
  revalidatePath("/admin", "layout");
  revalidatePath("/");
  revalidatePath("/produtos");
  revalidatePath("/produtos/[slug]", "page");
  revalidatePath("/artistas");
  revalidatePath("/artistas/[slug]", "page");
  revalidatePath("/categorias");
  revalidatePath("/categorias/[slug]", "page");
}

export async function createArtistAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const result = validateArtistAdminInput({
    artisticName: formData.get("artisticName"),
    brandName: formData.get("brandName"),
    biography: formData.get("biography"),
    instagramHandle: formData.get("instagramHandle"),
    brandInstagramHandle: formData.get("brandInstagramHandle"),
    isActive: formData.get("isActive"),
  });
  if (!result.success) return validationError(result);

  try {
    const artist = await adminCatalog.createArtist(result.data);
    refreshAdminCatalog();
    return {
      status: "success",
      message: "Artista cadastrado com sucesso.",
      recordLabel: artist.artisticName,
      recordUrl: `/admin/artistas/${artist.id}`,
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function updateArtistAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Artista inválido.");
  const result = validateArtistAdminInput({
    artisticName: formData.get("artisticName"),
    brandName: formData.get("brandName"),
    biography: formData.get("biography"),
    instagramHandle: formData.get("instagramHandle"),
    brandInstagramHandle: formData.get("brandInstagramHandle"),
    isActive: formData.get("isActive"),
  });
  if (!result.success) return validationError(result);

  try {
    const previous = (await adminCatalog.artist(id))?.artist;
    const before = previous && readArtistBiography(previous.biography);
    const input = result.data;
    const after = readArtistBiography(input.biography);
    // O formulário HTML pode alterar só as quebras de linha.
    if (
      previous &&
      before &&
      before.biography.replace(/\r\n/g, "\n") ===
        after.biography.replace(/\r\n/g, "\n")
    ) {
      input.biography =
        before.brandName === after.brandName &&
        before.brandInstagramHandle === after.brandInstagramHandle
          ? previous.biography
          : writeArtistBiography(
              after.brandName ?? "",
              after.brandInstagramHandle ?? null,
              before.biography,
            );
    }
    const artist = await adminCatalog.updateArtist(id, input);
    const saved = readArtistBiography(artist.biography);
    refreshAdminCatalog();
    return savedChanges(artist.artisticName, [
      ["Nome do artista", previous?.artisticName, artist.artisticName],
      ["Nome da marca", before?.brandName, saved.brandName],
      [
        "Instagram do artista",
        previous?.instagramHandle,
        artist.instagramHandle,
      ],
      [
        "Instagram da marca",
        before?.brandInstagramHandle,
        saved.brandInstagramHandle,
      ],
      ["Biografia", before?.biography, saved.biography],
      ["Status", previous?.isActive, artist.isActive],
    ]);
  } catch (error) {
    return operationError(error);
  }
}

export async function setArtistStatusAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Artista inválido.");
  const active = text(formData, "active") === "true";
  try {
    await adminCatalog.setArtistActive(id, active);
    refreshAdminCatalog();
    return {
      status: "success",
      message: active ? "Artista ativado." : "Artista desativado.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function createCategoryAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const result = validateCategoryAdminInput({
    name: formData.get("name"),
    slug: formData.get("slug"),
    description: formData.get("description"),
    parentId: formData.get("parentId"),
    displayOrder: formData.get("displayOrder"),
  });
  if (!result.success) return validationError(result);

  try {
    await adminCatalog.createCategory(result.data);
    refreshAdminCatalog();
    return { status: "success", message: "Categoria criada com sucesso." };
  } catch (error) {
    return operationError(error);
  }
}

export async function updateCategoryAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Categoria inválida.");
  const result = validateCategoryAdminInput({
    name: formData.get("name"),
    slug: formData.get("slug"),
    description: formData.get("description"),
    parentId: formData.get("parentId"),
    displayOrder: formData.get("displayOrder"),
    currentId: id,
  });
  if (!result.success) return validationError(result);

  try {
    await adminCatalog.updateCategory(id, result.data);
    refreshAdminCatalog();
    return { status: "success", message: "Categoria atualizada com sucesso." };
  } catch (error) {
    return operationError(error);
  }
}

export async function deleteCategoryAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Categoria inválida.");
  try {
    await adminCatalog.deleteCategory(id);
    refreshAdminCatalog();
    return { status: "success", message: "Categoria removida." };
  } catch (error) {
    return operationError(error);
  }
}

function readProductValidation(formData: FormData) {
  return validateProductAdminInput({
    name: formData.get("name"),
    slug: formData.get("slug"),
    description: formData.get("description"),
    artistId: formData.get("artistId"),
    categoryIds: formData.getAll("categoryIds"),
    material: formData.get("material"),
    productionTechnique: formData.get("productionTechnique"),
    price: formData.get("price"),
    publicationStatus: formData.get("publicationStatus"),
    characteristics: formData.get("characteristics"),
    mode: {
      simple: formData.get("simpleProduct") === "on",
      confirmed: formData.get("confirmProductMode") === "on",
      optionsSnapshot: text(formData, "optionsSnapshot"),
    },
  });
}

export async function createProductAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = readProductValidation(formData);
  if (!result.success) return validationError(result);
  try {
    const product = await adminCatalog.createProduct(result.data);
    const artistCost = text(formData, "artistCost");
    if (artistCost && product) {
      const financial = validateProductFinancialPricingInput({
        productId: product.id,
        variationId: "",
        artistCost,
        policyId: formData.get("financialPolicyId"),
        paymentMethod: "pending",
        paymentFeeRuleId: "",
        taxRuleId: "",
      });
      if (!financial.success) return validationError(financial);
      await financialService.savePricing(financial.data, session.user.id);
    }
    refreshAdminCatalog();
    return {
      status: "success",
      message: "Produto salvo como rascunho com sucesso.",
      recordLabel: product.name,
      recordUrl: `/admin/produtos/${product.id}`,
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function updateProductAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Produto inválido.");
  const result = readProductValidation(formData);
  if (!result.success) return validationError(result);
  try {
    const previous = await adminCatalog.product(id);
    const previousProduct = previous?.product;
    const artistCost = text(formData, "artistCost");
    const financial = artistCost
      ? validateProductFinancialPricingInput({
          productId: id,
          variationId: "",
          artistCost,
          policyId: formData.get("financialPolicyId"),
          paymentMethod: "pending",
          paymentFeeRuleId: "",
          taxRuleId: "",
        })
      : null;
    if (financial && !financial.success) return validationError(financial);
    const previousCost =
      financial &&
      (await financialService.productPricing(id)).find(
        ({ cost }) => cost.productId === id,
      )?.cost;
    const product = await adminCatalog.updateProduct(id, result.data);
    const financialChanges: [string, unknown, unknown][] = [];
    if (
      financial &&
      (previousCost?.artistCostInCents !== financial.data.artistCostInCents ||
        previousCost?.policyId !== financial.data.policyId)
    ) {
      const saved = await financialService.savePricing(
        financial.data,
        session.user.id,
      );
      financialChanges.push(
        [
          "Preço-base da mercadoria",
          previousCost?.artistCostInCents,
          saved.cost.artistCostInCents,
        ],
        [
          "Política de precificação",
          previousCost?.policyId,
          saved.cost.policyId,
        ],
      );
    }
    refreshAdminCatalog();
    return savedChanges(product.name, [
      ["Nome do produto", previousProduct?.name, product.name],
      ["Slug", previousProduct?.slug, product.slug],
      ["Descrição", previousProduct?.description, product.description],
      ["Artista", previousProduct?.artistId, product.artistId],
      [
        "Categorias",
        previous?.categories.map(({ id }) => id).sort(),
        [...result.data.categoryIds].sort(),
      ],
      ["Material", previousProduct?.material, product.material],
      [
        "Técnica de produção",
        previousProduct?.productionTechnique,
        product.productionTechnique,
      ],
      [
        "Características",
        previousProduct
          ? productAttributes(previousProduct.characteristics)
          : undefined,
        productAttributes(product.characteristics),
      ],
      [
        "Tipo de produto",
        previousProduct &&
          Boolean(readSimpleProductMode(previousProduct.characteristics)),
        Boolean(readSimpleProductMode(product.characteristics)),
      ],
      ["Preço da vitrine", previousProduct?.priceInCents, product.priceInCents],
      [
        "Status de publicação",
        previousProduct?.publicationStatus,
        product.publicationStatus,
      ],
      ...financialChanges,
    ]);
  } catch (error) {
    return operationError(error);
  }
}

export async function setProductStatusAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Produto inválido.");
  const value = text(formData, "status");
  if (value !== "draft" && value !== "published" && value !== "archived") {
    return invalidId("Status de publicação inválido.");
  }
  try {
    await adminCatalog.setProductStatus(id, value);
    refreshAdminCatalog();
    return {
      status: "success",
      message:
        value === "published"
          ? "Produto publicado."
          : value === "archived"
            ? "Produto arquivado."
            : "Produto movido para rascunho.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function createVariationAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const result = validateVariationAdminInput({
    productId: formData.get("productId"),
    sku: formData.get("sku"),
    color: formData.get("color"),
    size: formData.get("size"),
    availableQuantity: formData.get("availableQuantity"),
    specificPrice: formData.get("specificPrice"),
    isActive: formData.get("isActive"),
    isDefault: formData.get("isDefault"),
  });
  if (!result.success) return validationError(result);
  try {
    const variation = await adminCatalog.createVariation(result.data);
    refreshAdminCatalog();
    return {
      status: "success",
      message: "Variação adicionada.",
      recordLabel: `SKU ${variation.sku}`,
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function updateVariationAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Variação inválida.");
  const result = validateVariationAdminInput({
    productId: formData.get("productId"),
    sku: formData.get("sku"),
    color: formData.get("color"),
    size: formData.get("size"),
    availableQuantity: formData.get("availableQuantity"),
    specificPrice: formData.get("specificPrice"),
    isActive: formData.get("isActive"),
    isDefault: formData.get("isDefault"),
    optionName: formData.get("optionName"),
    optionLabel: formData.get("optionLabel"),
    blendName: formData.get("blendName"),
    productImageId: formData.get("productImageId"),
  });
  if (!result.success) return validationError(result);
  try {
    const previous = (
      await adminCatalog.product(result.data.productId)
    )?.variations.find((variation) => variation.id === id);
    const variation = await adminCatalog.updateVariation(id, result.data);
    refreshAdminCatalog();
    return savedChanges(`SKU ${variation.sku}`, [
      ["SKU", previous?.sku, variation.sku],
      ["Cor", previous?.color, variation.color],
      ["Tamanho", previous?.size, variation.size],
      [
        "Preço específico",
        previous?.specificPriceInCents,
        variation.specificPriceInCents,
      ],
      ["Status", previous?.isActive, variation.isActive],
      ["Exibir esta opção primeiro", previous?.isDefault, variation.isDefault],
      [
        "Tipo ou essência",
        [previous?.characteristics.Tipo, previous?.characteristics.Essência],
        [variation.characteristics.Tipo, variation.characteristics.Essência],
      ],
      [
        "Nome do blend",
        previous?.characteristics.nomeDoBlend,
        variation.characteristics.nomeDoBlend,
      ],
      [
        "Foto da variação",
        previous?.characteristics.productImageId,
        variation.characteristics.productImageId,
      ],
    ]);
  } catch (error) {
    return operationError(error);
  }
}

export async function saveSimpleProductSkuAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const variationId = text(formData, "variationId") || null;
  if (variationId && !isUuid(variationId)) return invalidId("SKU inválido.");
  const result = validateVariationAdminInput({
    productId: formData.get("productId"),
    sku: formData.get("sku"),
    availableQuantity: variationId ? "0" : formData.get("availableQuantity"),
  });
  if (!result.success) return validationError(result);
  try {
    const variation = await adminCatalog.saveSimpleProductSku(
      result.data,
      variationId,
    );
    refreshAdminCatalog();
    return {
      status: "success",
      message: "SKU salvo.",
      recordLabel: variation.sku,
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function updateStockAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const result = validateStockAdminInput({
    variationId: formData.get("variationId"),
    availableQuantity: formData.get("availableQuantity"),
    expectedAvailableQuantity: formData.get("expectedAvailableQuantity"),
    expectedUpdatedAt: formData.get("expectedUpdatedAt"),
  });
  if (!result.success) return validationError(result);
  try {
    const stock = await adminCatalog.updateStock(result.data);
    refreshAdminCatalog();
    return savedChanges("Estoque", [
      [
        "Quantidade",
        result.data.expectedAvailableQuantity,
        stock.availableQuantity,
      ],
    ]);
  } catch (error) {
    return operationError(error);
  }
}

export async function upsertShippingProfileAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const result = validateShippingProfileAdminInput({
    productId: formData.get("productId"),
    variationId: formData.get("variationId"),
    itemWeightGrams: formData.get("itemWeightGrams"),
    itemHeightCm: formData.get("itemHeightCm"),
    itemWidthCm: formData.get("itemWidthCm"),
    itemLengthCm: formData.get("itemLengthCm"),
    packageWeightGrams: formData.get("packageWeightGrams"),
    packageHeightCm: formData.get("packageHeightCm"),
    packageWidthCm: formData.get("packageWidthCm"),
    packageLengthCm: formData.get("packageLengthCm"),
    isFragile: formData.get("isFragile"),
    shipsSeparately: formData.get("shipsSeparately"),
    unitsPerPackage: formData.get("unitsPerPackage"),
  });
  if (!result.success) return validationError(result);
  try {
    const previous = await adminCatalog.shippingProfile(result.data);
    const profile = await adminCatalog.upsertShippingProfile(result.data);
    refreshAdminCatalog();
    return savedChanges("Perfil logístico", [
      ["Peso do item", previous?.itemWeightGrams, profile.itemWeightGrams],
      ["Altura do item", previous?.itemHeightCm, profile.itemHeightCm],
      ["Largura do item", previous?.itemWidthCm, profile.itemWidthCm],
      ["Comprimento do item", previous?.itemLengthCm, profile.itemLengthCm],
      [
        "Peso embalado",
        previous?.packageWeightGrams,
        profile.packageWeightGrams,
      ],
      ["Altura embalada", previous?.packageHeightCm, profile.packageHeightCm],
      ["Largura embalada", previous?.packageWidthCm, profile.packageWidthCm],
      [
        "Comprimento embalado",
        previous?.packageLengthCm,
        profile.packageLengthCm,
      ],
      [
        "Unidades por embalagem",
        previous?.unitsPerPackage,
        profile.unitsPerPackage,
      ],
      ["Produto frágil", previous?.isFragile, profile.isFragile],
      ["Envio separado", previous?.shipsSeparately, profile.shipsSeparately],
    ]);
  } catch (error) {
    return operationError(error);
  }
}

export async function requestImageUploadAction(
  _state: AdminActionState,
  _formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  if (!catalogImageStorage.configured) {
    return {
      status: "error",
      message:
        "Upload indisponível até um armazenamento privado ser autorizado e configurado.",
    };
  }
  return { status: "error", message: "Upload não disponível nesta etapa." };
}

export async function removeImageMetadataAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Imagem inválida.");
  try {
    await adminCatalog.removeImageMetadata(id);
    refreshAdminCatalog();
    return { status: "success", message: "Vínculo da imagem removido." };
  } catch (error) {
    return operationError(error);
  }
}

export async function createFinancialPolicyAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFinancialPolicyInput({
    code: formData.get("code"),
    version: formData.get("version"),
    effectiveFrom: formData.get("effectiveFrom"),
    effectiveUntil: formData.get("effectiveUntil"),
    source: formData.get("source"),
    approve: formData.get("approve"),
  });
  if (!result.success) return validationError(result);
  try {
    await financialService.createPolicy(result.data, session.user.id);
    refreshAdminCatalog();
    return {
      status: "success",
      message: result.data.approve
        ? "Política aprovada e registrada como imutável."
        : "Política salva como rascunho.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function createFinancialChargeRuleAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFinancialChargeRuleInput({
    kind: formData.get("kind"),
    name: formData.get("name"),
    paymentMethod: formData.get("paymentMethod"),
    percentage: formData.get("percentage"),
    fixedAmount: formData.get("fixedAmount"),
    incidenceBase: formData.get("incidenceBase"),
    applicationScope: formData.get("applicationScope"),
    effectiveFrom: formData.get("effectiveFrom"),
    effectiveUntil: formData.get("effectiveUntil"),
    source: formData.get("source"),
    approve: formData.get("approve"),
  });
  if (!result.success) return validationError(result);
  try {
    await financialService.createRule(result.data, session.user.id);
    refreshAdminCatalog();
    return {
      status: "success",
      message: result.data.approve
        ? "Regra aprovada e registrada como imutável."
        : "Regra salva como rascunho.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function saveProductFinancialPricingAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateProductFinancialPricingInput({
    productId: formData.get("productId"),
    variationId: formData.get("variationId"),
    artistCost: formData.get("artistCost"),
    policyId: formData.get("policyId"),
    paymentMethod: formData.get("paymentMethod"),
    paymentFeeRuleId: formData.get("paymentFeeRuleId"),
    taxRuleId: formData.get("taxRuleId"),
    isDefault: formData.get("isDefault"),
  });
  if (!result.success) return validationError(result);
  try {
    const saved = await financialService.savePricing(
      result.data,
      session.user.id,
    );
    refreshAdminCatalog();
    return {
      status: "success",
      message: saved.scenario
        ? "Cálculo salvo como pendente de validação humana."
        : "Custo salvo; taxas ou tributos aprovados ainda estão pendentes.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function validateProductPricingScenarioAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const id = text(formData, "id");
  if (!isUuid(id)) return invalidId("Cenário de precificação inválido.");
  try {
    await financialService.validateScenario(id, session.user.id);
    refreshAdminCatalog();
    return {
      status: "success",
      message: "Precificação validada e preço do catálogo sincronizado.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function reconcileFinancialSnapshotAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFinancialReconciliationInput({
    snapshotId: formData.get("snapshotId"),
    idempotencyKey: formData.get("idempotencyKey"),
    actualPaymentFee: formData.get("actualPaymentFee"),
    actualTax: formData.get("actualTax"),
    withholding: formData.get("withholding"),
    operatingExpense: formData.get("operatingExpense"),
    fiscalReference: formData.get("fiscalReference"),
    netReceived: formData.get("netReceived"),
    confirmedAt: formData.get("confirmedAt"),
    reference: formData.get("reference"),
  });
  if (!result.success) return validationError(result);
  try {
    const operation = await financialService.reconcileSnapshot(
      result.data,
      session.user.id,
    );
    revalidatePath("/admin/financeiro");
    if ("reviewReason" in operation && operation.reviewReason) {
      const reasons: Record<string, string> = {
        PAYMENT_NOT_AVAILABLE:
          "O pagamento está indisponível ou exige revisão manual.",
        REFUND: "O pagamento tem reembolso e exige revisão manual.",
        NET_MISMATCH:
          "O líquido ou os encargos divergem dos valores confirmados.",
        INSUFFICIENT_MARGIN:
          "A margem é insuficiente para os encargos informados.",
        INVALID_AMOUNTS: "Os valores precisam de revisão.",
      };
      return {
        status: "error",
        message:
          reasons[operation.reviewReason] ??
          "A conciliação exige revisão manual.",
      };
    }
    return {
      status: "success",
      message: operation.idempotent
        ? "A conciliação já havia sido registrada."
        : "Conciliação registrada com trilha de auditoria.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function recordFinancialPayoutAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFinancialPayoutInput({
    payableId: formData.get("payableId"),
    idempotencyKey: formData.get("idempotencyKey"),
    amount: formData.get("amount"),
    paidAt: formData.get("paidAt"),
    reference: formData.get("reference"),
  });
  if (!result.success) return validationError(result);
  try {
    const operation = await financialService.recordPayout(
      result.data,
      session.user.id,
    );
    revalidatePath("/admin/financeiro");
    return {
      status: "success",
      message: operation.idempotent
        ? "O repasse já havia sido registrado."
        : "Repasse manual registrado; nenhuma transferência foi iniciada.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function saveFiscalSettingsAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFiscalSettingsInput({
    legalName: formData.get("legalName"),
    tradeName: formData.get("tradeName"),
    cnpj: formData.get("cnpj"),
    stateRegistration: formData.get("stateRegistration"),
    municipalRegistration: formData.get("municipalRegistration"),
    postalCode: formData.get("postalCode"),
    street: formData.get("street"),
    number: formData.get("number"),
    complement: formData.get("complement"),
    neighborhood: formData.get("neighborhood"),
    city: formData.get("city"),
    stateCode: formData.get("stateCode"),
    taxRegimeCode: formData.get("taxRegimeCode"),
    taxRegimeDescription: formData.get("taxRegimeDescription"),
    defaultOperationNature: formData.get("defaultOperationNature"),
    issuerProvider: formData.get("issuerProvider"),
    issuerEnvironment: formData.get("issuerEnvironment"),
    requestAccountingValidation: formData.get("requestAccountingValidation"),
  });
  if (!result.success) return validationError(result);
  try {
    await fiscalService.saveSettings(result.data, session.user.id);
    revalidatePath("/admin/fiscal");
    revalidatePath("/admin/financeiro");
    return {
      status: "success",
      message:
        result.data.status === "pending_accounting_validation"
          ? "Configuração salva como pendente de validação contábil."
          : "Rascunho fiscal salvo sem ativar emissão.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function recordFiscalSettingsReviewAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFiscalSettingsReviewInput({
    revision: formData.get("revision"),
    decision: formData.get("decision"),
    accountant: formData.get("accountant"),
    reviewedOn: formData.get("reviewedOn"),
    reference: formData.get("reference"),
  });
  if (!result.success) return validationError(result);
  try {
    await fiscalService.recordSettingsReview(result.data, session.user.id);
    revalidatePath("/admin/fiscal");
    revalidatePath("/admin/financeiro");
    return {
      status: "success",
      message:
        result.data.decision === "approved"
          ? "Aprovação fiscal registrada."
          : "Rejeição fiscal registrada. A configuração pode ser corrigida para nova análise.",
    };
  } catch (error) {
    if (error instanceof AdminOperationError && error.code === "CONFLICT") {
      revalidatePath("/admin/fiscal");
    }
    return operationError(error);
  }
}

export async function saveProductFiscalProfileAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateProductFiscalProfileInput({
    productId: formData.get("productId"),
    ncm: formData.get("ncm"),
    cest: formData.get("cest"),
    originCode: formData.get("originCode"),
    defaultCfop: formData.get("defaultCfop"),
    commercialUnit: formData.get("commercialUnit"),
    additionalInformation: formData.get("additionalInformation"),
    requestAccountingValidation: formData.get("requestAccountingValidation"),
  });
  if (!result.success) return validationError(result);
  try {
    await fiscalService.saveProductProfile(result.data, session.user.id);
    revalidatePath("/admin/fiscal");
    return {
      status: "success",
      message: "Classificação fiscal salva sem inferir códigos ou tributos.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function createFiscalDocumentDraftAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await requireAdminSession();
  const result = validateFiscalDocumentDraftInput({
    orderId: formData.get("orderId"),
    documentType: formData.get("documentType"),
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!result.success) return validationError(result);
  try {
    const draft = await fiscalService.createDocumentDraft(
      result.data,
      session.user.id,
    );
    revalidatePath("/admin/fiscal");
    return {
      status: "success",
      message: draft.idempotent
        ? "O rascunho fiscal já havia sido preparado."
        : "Rascunho preparado para conferência; nenhuma nota foi emitida.",
    };
  } catch (error) {
    return operationError(error);
  }
}

export async function advanceOrderStatusAction(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  await requireAdminSession();
  const orderId = text(formData, "orderId");
  const nextStatus = text(formData, "nextStatus");
  if (
    !isUuid(orderId) ||
    !new Set(["preparing_shipment", "shipped", "delivered"]).has(nextStatus)
  ) {
    return invalidId("A transição do pedido é inválida.");
  }
  try {
    const result = await orderService.advanceFulfillment(
      orderId,
      nextStatus as "preparing_shipment" | "shipped" | "delivered",
    );
    revalidatePath("/admin/pedidos");
    revalidatePath(`/admin/pedidos/${orderId}`);
    revalidatePath(`/minha-conta/pedidos/${orderId}`);
    return {
      status: "success",
      message: result.changed
        ? "Status atualizado e notificação registrada quando a outbox estiver disponível."
        : "O pedido já estava neste status.",
    };
  } catch (error) {
    if (error instanceof OrderOperationError) {
      return { status: "error", message: error.message };
    }
    return operationError(error);
  }
}
