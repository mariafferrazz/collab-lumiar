import { SITE_ORIGIN } from "@/lib/site-origin";

export const META_CATALOG_ORIGIN = SITE_ORIGIN;

export type MetaCatalogProduct = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  status: "draft" | "published" | "archived";
  publicListing: boolean;
  productPriceInCents: number | null;
  artistName: string;
  categoryPath: string | null;
  images: { id: string; primary: boolean }[];
  variations: {
    id: string;
    sku: string;
    color: string | null;
    size: string | null;
    priceInCents: number | null;
    available: number | null;
    hasShippingProfile: boolean;
  }[];
};

const columns = [
  "id",
  "title",
  "description",
  "condition",
  "availability",
  "price",
  "link",
  "image_link",
  "additional_image_link",
  "brand",
  "product_type",
  "item_group_id",
  "color",
  "size",
] as const;

type MetaCatalogRow = Record<(typeof columns)[number], string>;

export const metaCatalogIssues = {
  unpublished: "O produto precisa estar publicado.",
  invisible:
    "Confira o artista ativo, a publicação e a variação padrão comercial.",
  category: "Vincule uma categoria válida.",
  price: "Valide o preço collab-pricing-v3.",
  noSkus: "Cadastre uma variação ativa.",
  shipping: "Cadastre o perfil de embalagem do produto ou SKU.",
  inventory: "Confira o saldo do estoque multicanal.",
  image: "A imagem principal precisa estar pronta e ter ao menos 500 × 500 px.",
  text: "Confira o título, a descrição, a categoria e a identificação do artista ou SKU.",
} as const;

type Issue = {
  productId: string;
  productName: string;
  sku?: string;
  reasons: (keyof typeof metaCatalogIssues)[];
};

function validText(value: string, maxLength: number, allowEmpty = false) {
  return (
    (allowEmpty || value.length > 0) &&
    Array.from(value).length <= maxLength &&
    !/^[=+@\-\t\r\n]/u.test(value)
  );
}

function normalizedText(value: string | null) {
  return value?.trim().replace(/\s+/gu, " ") ?? "";
}

function isPrice(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value > 0;
}

export function prepareMetaCatalog(products: MetaCatalogProduct[]) {
  const rows: MetaCatalogRow[] = [];
  const issues: Issue[] = [];
  let eligibleProducts = 0;
  for (const product of products) {
    const productName = normalizedText(product.name);
    const description = normalizedText(product.description);
    const brand = normalizedText(product.artistName);
    const categoryPath = normalizedText(product.categoryPath);
    const image = product.images.find(({ primary }) => primary);
    const issue = { productId: product.id, productName };
    const reasons: Issue["reasons"] = [];
    if (product.status !== "published") {
      issues.push({ ...issue, reasons: ["unpublished"] });
      continue;
    }
    if (!categoryPath) reasons.push("category");
    if (!image) reasons.push("image");
    if (!isPrice(product.productPriceInCents)) reasons.push("price");
    if (!product.variations.length) reasons.push("noSkus");
    if (!product.publicListing) reasons.push("invisible");
    if (
      !validText(productName, 200) ||
      !validText(description, 9999) ||
      !validText(brand, 100) ||
      !validText(categoryPath, 750, true)
    ) {
      reasons.push("text");
    }
    if (reasons.length || !image) {
      issues.push({ ...issue, reasons });
      continue;
    }

    const imageUrl = (assetId: string) =>
      new URL(
        `/media/public/${encodeURIComponent(assetId)}/catalog.jpg`,
        META_CATALOG_ORIGIN,
      ).href;
    const additionalImages = product.images
      .filter(({ id }) => id !== image.id)
      .slice(0, 50)
      .map(({ id }) => imageUrl(id))
      .join(", ");
    const previousCount = rows.length;
    for (const variation of product.variations) {
      const skuReasons: Issue["reasons"] = [];
      const sku = normalizedText(variation.sku);
      const color = normalizedText(variation.color);
      const size = normalizedText(variation.size);
      const variantLabel = [color, size].filter(Boolean).join(" / ") || sku;
      const title =
        product.variations.length > 1
          ? `${productName} — ${variantLabel}`
          : productName;
      if (
        !validText(sku, 100) ||
        !validText(title, 200) ||
        !validText(color, 200, true) ||
        !validText(size, 200, true)
      ) {
        skuReasons.push("text");
      }
      const price = variation.priceInCents;
      const available = variation.available;
      if (!isPrice(price)) skuReasons.push("price");
      if (!variation.hasShippingProfile) skuReasons.push("shipping");
      if (
        available === null ||
        !Number.isSafeInteger(available) ||
        available < 0
      ) {
        skuReasons.push("inventory");
      }
      if (skuReasons.length || price === null || available === null) {
        issues.push({ ...issue, sku, reasons: skuReasons });
        continue;
      }
      const link = new URL(
        `/produtos/${encodeURIComponent(product.slug)}`,
        META_CATALOG_ORIGIN,
      );
      link.searchParams.set("variacao", variation.id);
      rows.push({
        id: `sku-${variation.id}`,
        title,
        description,
        condition: "new",
        availability: available > 0 ? "in stock" : "out of stock",
        price: `${(price / 100).toFixed(2)} BRL`,
        link: link.href,
        image_link: imageUrl(image.id),
        additional_image_link: additionalImages,
        brand,
        product_type: categoryPath,
        item_group_id: `produto-${product.id}`,
        color,
        size,
      });
    }
    if (rows.length > previousCount) eligibleProducts++;
  }
  return {
    rows,
    issues,
    eligibleProducts,
    productsWithIssues: new Set(issues.map(({ productId }) => productId)).size,
  };
}

export function formatMetaCatalogCsv(rows: MetaCatalogRow[]) {
  const data = rows.map((row) =>
    columns.map((column) => `"${row[column].replaceAll('"', '""')}"`).join(","),
  );
  return [columns.join(","), ...data, ""].join("\r\n");
}
