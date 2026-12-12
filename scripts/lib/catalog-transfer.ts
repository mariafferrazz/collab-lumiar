import "server-only";

import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import type { TransactionSql } from "postgres";

import { isUuid } from "@/lib/admin/validation";
import {
  CURRENT_PRICING_VERSION,
  calculateFixedMarginPrice,
  type FinancialChargeInput,
} from "@/lib/financial/calculation";
import type { MediaTarget } from "@/lib/media/types";
import { isArtistImageRole, MEDIA_MAX_FILE_BYTES } from "@/lib/media/types";

export const CATALOG_FORMAT = "collab-catalog-transfer-v1";
export const CATALOG_LOCK = [1129270348, 1128354881] as const;

const definitions = {
  artists: "id artistic_name biography instagram_handle is_active",
  categories: "id name slug description parent_id display_order",
  products:
    "id name slug description artist_id material production_technique characteristics price_in_cents publication_status published_at",
  product_categories: "product_id category_id",
  product_variations:
    "id product_id sku color size characteristics available_quantity specific_price_in_cents is_active is_default",
  shipping_profiles:
    "id product_id variation_id item_weight_grams item_height_cm item_width_cm item_length_cm package_weight_grams package_height_cm package_width_cm package_length_cm is_fragile ships_separately units_per_package",
  financial_pricing_policies:
    "id code version commercial_markup_basis_points owner_share_basis_points organizer_share_basis_points status effective_from effective_until source",
  financial_charge_rules:
    "id kind name payment_method percentage_basis_points fixed_amount_in_cents incidence_base application_scope status effective_from effective_until source",
  product_financial_costs:
    "id product_id variation_id policy_id artist_cost_in_cents commercial_addition_in_cents owner_share_in_cents organizer_share_in_cents rounding_residual_in_cents commercial_base_in_cents calculation_version",
  product_pricing_scenarios:
    "id cost_id payment_method payment_fee_rule_id tax_rule_id expected_payment_fee_in_cents expected_tax_in_cents calculation_residual_in_cents final_merchandise_price_in_cents status is_default calculation_version",
} as const;

type Table = keyof typeof definitions;
type Row = Record<string, unknown>;
export const catalogTables = Object.keys(definitions) as Table[];
export const imageExtensions = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
} as const;
export type ImageEntry = {
  id: string;
  target: MediaTarget;
  sourceProductImageId?: string;
  contentType: keyof typeof imageExtensions;
  sha256: string;
  altText: string;
  order: number;
  primary: boolean;
};
export type CatalogBundle = {
  format: typeof CATALOG_FORMAT;
  pricing: typeof CURRENT_PRICING_VERSION;
  rows: Record<Table, Row[]>;
  images: ImageEntry[];
};

export class CatalogTransferError extends Error {}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CatalogTransferError(message);
}
function record(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}
function exactKeys(value: Row, fields: string[]) {
  return (
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}
export function catalogColumns(table: Table) {
  return definitions[table].split(" ");
}
export function catalogKeys(table: Table) {
  return table === "product_categories"
    ? ["product_id", "category_id"]
    : ["id"];
}
export function quoteCatalogIdentifier(value: string) {
  // Table and column names come from the allowlist above or explicit internal columns.
  if (!/^[a-z_]+$/u.test(value))
    throw new CatalogTransferError("Identificador de transferência inválido.");
  return `"${value}"`;
}
export function sha256(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}

export async function readCatalogRows(tx: TransactionSql) {
  const entries = await Promise.all(
    catalogTables.map(async (table) => {
      const columns = catalogColumns(table)
        .map(quoteCatalogIdentifier)
        .join(", ");
      const order = catalogKeys(table).map(quoteCatalogIdentifier).join(", ");
      const filter =
        table === "product_pricing_scenarios"
          ? "WHERE calculation_version = $1"
          : "";
      const rows = await tx.unsafe<{ row: Row }[]>(
        "SELECT to_jsonb(source) AS row FROM (SELECT " +
          columns +
          " FROM public." +
          quoteCatalogIdentifier(table) +
          " " +
          filter +
          " ORDER BY " +
          order +
          ") source",
        filter ? [CURRENT_PRICING_VERSION] : [],
      );
      return [table, rows.map(({ row }) => row)] as const;
    }),
  );
  return Object.fromEntries(entries) as CatalogBundle["rows"];
}

export function parseCatalogBundle(
  raw: unknown,
  storefront = false,
): CatalogBundle {
  assert(
    record(raw) &&
      exactKeys(raw, ["format", "pricing", "rows", "images"]) &&
      raw.format === CATALOG_FORMAT &&
      raw.pricing === CURRENT_PRICING_VERSION &&
      record(raw.rows) &&
      exactKeys(raw.rows, catalogTables) &&
      Array.isArray(raw.images),
    "Formato de catálogo não reconhecido.",
  );
  const { rows, images } = raw as CatalogBundle;
  const byId = new Map<Table, Map<unknown, Row>>();
  for (const table of catalogTables) {
    assert(Array.isArray(rows[table]), `Tabela inválida no catálogo: ${table}`);
    const seen = new Set<string>();
    for (const row of rows[table]) {
      const keys = catalogKeys(table);
      assert(
        record(row) &&
          exactKeys(row, catalogColumns(table)) &&
          keys.every((key) => uuid(row[key])),
        `Linha fora da lista permitida: ${table}`,
      );
      const key = keys.map((column) => row[column]).join("/");
      assert(!seen.has(key), `Registro duplicado no catálogo: ${table}`);
      seen.add(key);
    }
    byId.set(table, new Map(rows[table].map((row) => [row.id, row])));
  }
  function requireRef(id: unknown, table: Table) {
    const row = byId.get(table)?.get(id);
    assert(row, `Vínculo ausente no catálogo: ${table}`);
    return row;
  }
  for (const category of rows.categories) {
    const lineage = new Set([category.id]);
    for (
      let parent = category.parent_id;
      parent !== null;
      parent = requireRef(parent, "categories").parent_id
    ) {
      assert(!lineage.has(parent), "Ciclo na hierarquia de categorias.");
      lineage.add(parent);
    }
  }
  for (const link of rows.product_categories) {
    requireRef(link.product_id, "products");
    requireRef(link.category_id, "categories");
  }
  for (const variation of rows.product_variations) {
    requireRef(variation.product_id, "products");
    assert(
      Number.isSafeInteger(variation.available_quantity) &&
        Number(variation.available_quantity) >= 0,
      "Saldo inválido para SKU.",
    );
  }
  for (const entry of [
    ...rows.shipping_profiles,
    ...rows.product_financial_costs,
  ]) {
    assert(
      (entry.product_id === null) !== (entry.variation_id === null),
      "Destino de embalagem ou custo inválido.",
    );
    if (entry.product_id !== null) requireRef(entry.product_id, "products");
    else requireRef(entry.variation_id, "product_variations");
    if (Object.hasOwn(entry, "policy_id"))
      requireRef(entry.policy_id, "financial_pricing_policies");
  }
  const validatedDefaults = new Map<unknown, unknown>();
  for (const price of rows.product_pricing_scenarios) {
    const cost = requireRef(price.cost_id, "product_financial_costs");
    if (price.payment_fee_rule_id !== null)
      requireRef(price.payment_fee_rule_id, "financial_charge_rules");
    if (price.tax_rule_id !== null)
      requireRef(price.tax_rule_id, "financial_charge_rules");
    assert(
      price.calculation_version === CURRENT_PRICING_VERSION,
      "Versão de precificação incompatível.",
    );
    if (price.status === "validated") {
      const expectedKinds = ["payment_fee", "tax"] as const;
      const rules: FinancialChargeInput[] = [];
      for (const [index, ruleId] of [
        price.payment_fee_rule_id,
        price.tax_rule_id,
      ].entries()) {
        if (ruleId === null) continue;
        const rule = requireRef(ruleId, "financial_charge_rules");
        assert(
          rule.status === "approved" &&
            rule.kind === expectedKinds[index] &&
            rule.application_scope === "per_item" &&
            (rule.kind !== "payment_fee" ||
              String(rule.payment_method).toLowerCase() ===
                String(price.payment_method).toLowerCase()),
          "Taxa ou imposto de um preço validado exige revisão antes da transferência.",
        );
        rules.push({
          id: String(rule.id),
          kind: rule.kind as FinancialChargeInput["kind"],
          percentageBasisPoints: Number(rule.percentage_basis_points),
          fixedAmountInCents: Number(rule.fixed_amount_in_cents),
          incidenceBase:
            rule.incidence_base as FinancialChargeInput["incidenceBase"],
          applicationScope: "per_item",
        });
      }
      const calculated = calculateFixedMarginPrice(
        Number(cost.artist_cost_in_cents),
        rules,
        CURRENT_PRICING_VERSION,
      );
      assert(
        price.final_merchandise_price_in_cents ===
          calculated.finalMerchandisePriceInCents &&
          price.expected_payment_fee_in_cents ===
            calculated.paymentFeeInCents &&
          price.expected_tax_in_cents === calculated.taxInCents &&
          price.calculation_residual_in_cents ===
            calculated.calculationResidualInCents,
        "Preço ou encargos validados divergem da regra collab-pricing-v3.",
      );
      if (price.is_default === true) {
        validatedDefaults.set(
          cost.product_id ?? cost.variation_id,
          price.final_merchandise_price_in_cents,
        );
      }
    }
  }

  const ids = new Set<string>();
  const slots = new Set<string>();
  const primaries = new Set<string>();
  const sourceImageOwners = new Map<string, string>();
  for (const image of images) {
    assert(
      record(image) &&
        exactKeys(image, [
          "id",
          "target",
          "contentType",
          "sha256",
          "altText",
          "order",
          "primary",
          ...(Object.hasOwn(image, "sourceProductImageId")
            ? ["sourceProductImageId"]
            : []),
        ]) &&
        uuid(image.id) &&
        record(image.target) &&
        uuid(image.target.id) &&
        ((image.target.type === "product" &&
          exactKeys(image.target, ["type", "id"])) ||
          (image.target.type === "artist" &&
            exactKeys(image.target, ["type", "id", "role"]) &&
            isArtistImageRole(image.target.role))) &&
        Object.hasOwn(imageExtensions, image.contentType) &&
        /^[0-9a-f]{64}$/u.test(image.sha256) &&
        typeof image.altText === "string" &&
        image.altText.trim().length > 0 &&
        image.altText.length <= 300 &&
        Number.isSafeInteger(image.order) &&
        image.order >= 0 &&
        typeof image.primary === "boolean",
      "Imagem ou vínculo de imagem inválido.",
    );
    requireRef(
      image.target.id,
      image.target.type === "product" ? "products" : "artists",
    );
    const slot =
      image.target.type === "product" ? String(image.order) : image.target.role;
    const key = [image.target.type, image.target.id, slot].join("/");
    assert(
      !ids.has(image.id) && !slots.has(key),
      "Mídia duplicada no catálogo.",
    );
    if (Object.hasOwn(image, "sourceProductImageId")) {
      assert(
        image.target.type === "product" &&
          uuid(image.sourceProductImageId) &&
          !sourceImageOwners.has(image.sourceProductImageId),
        "Identificador original de imagem inválido ou duplicado.",
      );
      sourceImageOwners.set(image.sourceProductImageId, image.target.id);
    }
    ids.add(image.id);
    slots.add(key);
    if (image.target.type === "product" && image.primary) {
      assert(
        !primaries.has(image.target.id),
        "Produto com mais de uma mídia principal.",
      );
      primaries.add(image.target.id);
    }
  }
  for (const variation of rows.product_variations) {
    const details = variation.characteristics;
    if (record(details) && Object.hasOwn(details, "productImageId")) {
      assert(
        uuid(details.productImageId) &&
          sourceImageOwners.get(details.productImageId) ===
            variation.product_id,
        "A imagem de uma variação precisa pertencer ao produto do mesmo lote.",
      );
    }
  }
  for (const product of rows.products) {
    requireRef(product.artist_id, "artists");
    assert(
      ["draft", "published", "archived"].includes(
        String(product.publication_status),
      ),
      "Estado do produto inválido.",
    );
    if (storefront || product.publication_status !== "published") continue;
    const variants = rows.product_variations.filter(
      (row) => row.product_id === product.id && row.is_active,
    );
    assert(
      validatedDefaults.get(product.id) === product.price_in_cents &&
        Number(product.price_in_cents) > 0 &&
        typeof product.published_at === "string" &&
        primaries.has(String(product.id)) &&
        rows.product_categories.some((row) => row.product_id === product.id) &&
        variants.some((row) => row.is_default) &&
        variants.every(
          (row) =>
            row.specific_price_in_cents === null ||
            validatedDefaults.get(row.id) === row.specific_price_in_cents,
        ),
      "Produto publicado sem preço v3, SKU, categoria ou mídia comercial compatível. Revise o lote.",
    );
  }
  return raw as CatalogBundle;
}

export function imageFile(directory: string, image: ImageEntry) {
  return path.join(
    directory,
    "images",
    image.id + imageExtensions[image.contentType],
  );
}

export async function readVerifiedCatalogImage(
  directory: string,
  image: ImageEntry,
) {
  const file = imageFile(directory, image);
  const stat = await lstat(file);
  assert(
    stat.isFile() &&
      !stat.isSymbolicLink() &&
      stat.size > 0 &&
      stat.size <= MEDIA_MAX_FILE_BYTES,
    "Originais precisam ser arquivos regulares dentro do lote.",
  );
  const bytes = await readFile(file);
  assert(
    bytes.byteLength <= MEDIA_MAX_FILE_BYTES && sha256(bytes) === image.sha256,
    "Checksum de imagem divergente.",
  );
  return bytes;
}

export function catalogSummary(bundle: CatalogBundle) {
  return {
    ...Object.fromEntries(
      catalogTables.map((table) => [table, bundle.rows[table].length]),
    ),
    images: bundle.images.length,
    drafts: bundle.rows.products.filter(
      (row) => row.publication_status === "draft",
    ).length,
  };
}
