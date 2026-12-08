import "server-only";

import { createHash } from "node:crypto";
import type {
  TikTokAttributeSelections,
  TikTokListingSettings,
} from "@/db/schema/tiktok-shop-catalog";

export class TikTokCatalogError extends Error {}

export const remoteId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9]{1,160}$/.test(value);
export const localId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function remoteList(
  value: unknown,
  key: string,
): Record<string, unknown>[] {
  const items = isRecord(value) ? value[key] : undefined;
  if (!Array.isArray(items) || !items.every(isRecord)) {
    throw new TikTokCatalogError(
      "O TikTok retornou dados de catálogo inválidos.",
    );
  }
  return items;
}

export type TikTokAttribute = {
  id: string;
  name: string;
  kind: "product" | "sales";
  required: boolean;
  multiple: boolean;
  custom: boolean;
  values: { id: string; name: string }[];
};

export function categoryAttributes(data: unknown): TikTokAttribute[] {
  return remoteList(data, "attributes").map((row) => {
    if (
      !remoteId(row.id) ||
      typeof row.name !== "string" ||
      (row.type !== "PRODUCT_PROPERTY" && row.type !== "SALES_PROPERTY")
    ) {
      throw new TikTokCatalogError(
        "A categoria retornou um atributo inválido.",
      );
    }
    const values = remoteList({ values: row.values ?? [] }, "values").map(
      (value) => {
        if (!remoteId(value.id) || typeof value.name !== "string") {
          throw new TikTokCatalogError(
            "A categoria retornou uma opção inválida.",
          );
        }
        return { id: value.id, name: value.name };
      },
    );
    return {
      id: row.id,
      name: row.name,
      kind: row.type === "PRODUCT_PROPERTY" ? "product" : "sales",
      required: row.is_requried === true || row.is_required === true,
      multiple: row.is_multiple_selection === true,
      custom: row.is_customizable === true,
      values,
    };
  });
}

export interface ListingPhoto {
  assetId: string;
  altText: string;
  width: number;
  height: number;
  sha256: string;
}

export interface CatalogVariant {
  id: string;
  sku: string;
  color: string | null;
  size: string | null;
  sitePriceInCents: number;
  financialPriceInCents: number | null;
  parcel: {
    weight: number;
    height: number;
    width: number;
    length: number;
    units: number;
  } | null;
}

export interface ListingSource {
  productId: string;
  title: string;
  artist: string;
  description: string | null;
  photos: ListingPhoto[];
  variations: CatalogVariant[];
}

function escapeDescription(value: string) {
  const escapes: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
  };
  return value
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => `<p>${line.replace(/[&<>]/g, (char) => escapes[char])}</p>`)
    .join("");
}

function valuesFor(
  attribute: TikTokAttribute,
  selection: TikTokAttributeSelections,
  errors: string[],
  label = "",
) {
  const proposed = selection[attribute.id] ?? [];
  const prefix = label ? `${label} — ` : "";
  if (attribute.required && !proposed.length)
    errors.push(`${prefix}Preencha ${attribute.name}.`);
  if (
    proposed.length > 1 &&
    (attribute.kind === "sales" || !attribute.multiple)
  ) {
    errors.push(`${prefix}Selecione apenas um valor em ${attribute.name}.`);
  }
  return proposed.flatMap<{ id?: string; name?: string }>((entry) => {
    if (entry.startsWith("id:")) {
      const id = entry.slice(3);
      if (attribute.values.some((value) => value.id === id)) return [{ id }];
    }
    if (entry.startsWith("text:") && attribute.custom) {
      const name = entry.slice(5).trim();
      if (name && name.length <= (attribute.kind === "sales" ? 50 : 2_000))
        return [{ name }];
    }
    errors.push(`${prefix}Atualize a opção de ${attribute.name}.`);
    return [];
  });
}

export function channelPrices(
  source: ListingSource,
  settings: TikTokListingSettings,
  errors: string[],
) {
  return source.variations.map((variation) => {
    const price =
      settings.variations.find((item) => item.variationId === variation.id)
        ?.priceInCents ?? variation.financialPriceInCents;
    if (!variation.financialPriceInCents) {
      errors.push(
        `SKU ${variation.sku} precisa de custo cadastrado no Financeiro.`,
      );
    } else if (price !== variation.financialPriceInCents) {
      errors.push(
        `SKU ${variation.sku} deve respeitar o preço-base cadastrado mais 60%.`,
      );
    }
    return { variation, price };
  });
}

export function buildListingPreview(input: {
  source: ListingSource;
  settings: TikTokListingSettings;
  categoryId: string;
  categoryAvailable: boolean;
  warehouseAvailable: boolean;
  attributes: TikTokAttribute[];
  additionalRequirements: string[];
  revision: number;
}) {
  const { source, settings, attributes, categoryId } = input;
  const errors = [...input.additionalRequirements];
  if (!input.categoryAvailable)
    errors.push("Selecione uma categoria final autorizada pelo TikTok Shop.");
  if (!input.warehouseAvailable)
    errors.push("Selecione um armazém elegível do TikTok Shop.");
  const title = source.title.trim();
  const description = escapeDescription(source.description?.trim() ?? "");
  if (!title || [...title].length > 300)
    errors.push("O título deve ter entre 1 e 300 caracteres.");
  if (!description || description.length > 10_000)
    errors.push("Preencha uma descrição de até 10.000 caracteres formatados.");
  if (!source.photos.length || source.photos.length > 9)
    errors.push("Use de 1 a 9 imagens processadas do catálogo.");
  if (
    source.photos.some(({ width, height }) =>
      [width, height].some((size) => size < 300 || size > 4_000),
    )
  ) {
    errors.push(
      "As imagens precisam ter de 300 a 4.000 pixels em cada dimensão.",
    );
  }
  if (source.variations.length < 1 || source.variations.length > 300) {
    errors.push("O anúncio precisa de 1 a 300 SKUs ativos.");
  }
  const parcel = source.variations[0]?.parcel;
  if (
    parcel?.units !== 1 ||
    source.variations.some(
      (variant) =>
        !variant.parcel ||
        JSON.stringify(variant.parcel) !== JSON.stringify(parcel),
    )
  ) {
    errors.push(
      "Cadastre medidas de embalagem iguais para os SKUs deste anúncio, com uma unidade por pacote.",
    );
  }
  const productAttributes = attributes
    .filter((item) => item.kind === "product")
    .flatMap((item) => {
      const values = valuesFor(item, settings.productAttributes, errors);
      return values.length ? [{ id: item.id, values }] : [];
    });
  const extraProductAttributes = Object.keys(settings.productAttributes).some(
    (id) =>
      !attributes.some((item) => item.kind === "product" && item.id === id),
  );
  if (extraProductAttributes)
    errors.push("Revise os atributos salvos para a categoria atual.");

  const prices = channelPrices(source, settings, errors);
  const skuRows = prices.map(({ variation, price }) => {
    const selection =
      settings.variations.find((item) => item.variationId === variation.id)
        ?.attributes ?? {};
    if (!/^\S{1,50}$/u.test(variation.sku))
      errors.push(`SKU inválido para o TikTok Shop: ${variation.sku}.`);
    if (
      Object.keys(selection).some(
        (id) =>
          !attributes.some((item) => item.kind === "sales" && item.id === id),
      )
    ) {
      errors.push(`Atualize os atributos de variação do SKU ${variation.sku}.`);
    }
    const sales = attributes
      .filter((item) => item.kind === "sales")
      .flatMap<{ id: string; value_id?: string; value_name?: string }>(
        (item) => {
          const [value] = valuesFor(item, selection, errors, variation.sku);
          if (!value) return [];
          return value.id
            ? [{ id: item.id, value_id: value.id }]
            : [{ id: item.id, value_name: value.name }];
        },
      )
      .sort((a, b) => a.id.localeCompare(b.id));
    // TikTok also accepts custom sales axes when the category has no suitable built-in axis.
    const nativeSales = sales.length
      ? sales
      : [
          ...(variation.color
            ? [{ name: "Cor", value_name: variation.color }]
            : []),
          ...(variation.size
            ? [{ name: "Tamanho", value_name: variation.size }]
            : []),
        ];
    return {
      seller_sku: variation.sku,
      external_sku_id: variation.id,
      ...(nativeSales.length ? { sales_attributes: nativeSales } : {}),
      price: { currency: "BRL", amount: ((price ?? 0) / 100).toFixed(2) },
      inventory: [{ warehouse_id: settings.warehouseId, quantity: 0 }],
    };
  });
  if (skuRows.length > 1) {
    const axes = skuRows.map((sku) =>
      sku.sales_attributes
        ?.map((value) => ("id" in value ? value.id : value.name))
        .join(":"),
    );
    const combinations = skuRows.map((sku) =>
      JSON.stringify(sku.sales_attributes ?? []).toLowerCase(),
    );
    if (
      axes.some((axis) => !axis || axis !== axes[0]) ||
      new Set(combinations).size !== skuRows.length
    ) {
      errors.push(
        "Cada SKU precisa da mesma combinação de atributos de variação, com valores distintos por SKU.",
      );
    }
  }
  if (
    skuRows.some(
      (sku) =>
        (sku.sales_attributes?.length ?? 0) > 3 ||
        sku.sales_attributes?.some(
          (value) => value.value_name && value.value_name.length > 50,
        ),
    )
  ) {
    errors.push(
      "Use até três atributos de variação e valores personalizados de até 50 caracteres.",
    );
  }
  const payload = {
    title,
    description,
    category_id: categoryId,
    category_version: "v1",
    product_attributes: productAttributes,
    skus: skuRows,
    ...(parcel
      ? {
          package_weight: { unit: "GRAM", value: String(parcel.weight) },
          package_dimensions: {
            unit: "CENTIMETER",
            length: String(parcel.length),
            width: String(parcel.width),
            height: String(parcel.height),
          },
        }
      : {}),
  };
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        product: source.productId,
        payload,
        photos: source.photos,
        revision: input.revision,
      }),
    )
    .digest("hex");
  return { errors: [...new Set(errors)], fingerprint, payload, prices };
}

export function matchRemoteSkus(
  variations: Pick<CatalogVariant, "id" | "sku">[],
  remote: Record<string, unknown>[],
  explicit: Readonly<Record<string, string>> = {},
) {
  if (
    !variations.length ||
    remote.length !== variations.length ||
    remote.some((sku) => !remoteId(sku.id))
  ) {
    throw new TikTokCatalogError(
      "O anúncio precisa ter a mesma quantidade de SKUs ativos do produto interno.",
    );
  }
  const used = new Set<string>();
  return variations.map(({ id, sku }) => {
    const selected = explicit[id];
    const byVariation = remote.filter((item) => item.external_sku_id === id);
    const matches = selected
      ? remote.filter((item) => item.id === selected)
      : byVariation.length
        ? byVariation
        : remote.filter((item) => item.seller_sku === sku);
    const remoteSkuId = matches[0]?.id;
    if (
      matches.length !== 1 ||
      !remoteId(remoteSkuId) ||
      used.has(remoteSkuId)
    ) {
      throw new TikTokCatalogError(
        `Informe um ID de SKU do anúncio para ${sku}, sem reutilizar o mesmo SKU.`,
      );
    }
    used.add(remoteSkuId);
    return { variationId: id, externalSkuId: remoteSkuId };
  });
}
