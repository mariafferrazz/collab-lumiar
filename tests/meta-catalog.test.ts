import assert from "node:assert/strict";
import test from "node:test";

import {
  formatMetaCatalogCsv,
  type MetaCatalogProduct,
  prepareMetaCatalog,
} from "../src/lib/catalog/meta-catalog";

const item: MetaCatalogProduct = {
  id: "a5e4f315-6dbe-4bbe-8048-23f39774804a",
  slug: "escultura",
  name: 'Escultura, série "Rio"',
  description: "Escultura feita à mão em madeira reaproveitada.",
  status: "published",
  publicListing: true,
  productPriceInCents: 16000,
  artistName: "Ateliê Rio",
  categoryPath: "Arte > Esculturas",
  images: [
    { id: "image", primary: true },
    { id: "second", primary: false },
  ],
  variations: [
    {
      id: "a263212e-9782-4fff-96df-9b56511e18ac",
      sku: "RIO-1",
      color: "Cru",
      size: null,
      priceInCents: 16000,
      available: 1,
      hasShippingProfile: true,
    },
    {
      id: "20844058-700c-47bb-b8ab-117dd3df40d8",
      sku: "RIO-2",
      color: null,
      size: null,
      priceInCents: 20510,
      available: 0,
      hasShippingProfile: true,
    },
  ],
};

test("CSV Meta mantém identificadores por variação, preço BRL e saldo por SKU", () => {
  const result = prepareMetaCatalog([item]);
  assert.equal(result.eligibleProducts, 1);
  assert.equal(result.issues.length, 0);
  assert.deepEqual(
    result.rows.map(({ price }) => price),
    ["160.00 BRL", "205.10 BRL"],
  );
  assert.deepEqual(
    result.rows.map(({ availability }) => availability),
    ["in stock", "out of stock"],
  );
  const [first, second] = result.rows;
  assert.equal(first?.id, "sku-a263212e-9782-4fff-96df-9b56511e18ac");
  assert.equal(first?.item_group_id, second?.item_group_id);
  assert.equal(
    first?.link,
    "https://www.collablumiar.com.br/produtos/escultura?variacao=a263212e-9782-4fff-96df-9b56511e18ac",
  );
  assert.equal(
    first?.image_link,
    "https://www.collablumiar.com.br/media/public/image/catalog.jpg",
  );
  assert.equal(first?.product_type, "Arte > Esculturas");
  const csv = formatMetaCatalogCsv(result.rows);
  assert.ok(
    csv.startsWith(
      "id,title,description,condition,availability,price,link,image_link,",
    ),
  );
  assert.match(csv, /"Escultura, série ""Rio"" — Cru"/u);
  assert.equal(csv.split("\r\n").length, 4);
  const updated = structuredClone(item);
  const variant = updated.variations[0];
  if (!variant) throw new Error("Fixture sem variação.");
  variant.sku = "NOVO-SKU";
  assert.equal(prepareMetaCatalog([updated]).rows[0]?.id, first?.id);
});

test("relata impedimentos e exclui rascunho, fórmula e SKU comercialmente inválido", () => {
  const draft = {
    ...item,
    id: "draft",
    slug: "gente-de-madeira",
    status: "draft",
  } as const;
  const noImage = { ...item, id: "no-media", images: [] };
  const formula = { ...item, id: "formula", description: '=HYPERLINK("bad")' };
  const partial = structuredClone(item);
  const invalid = partial.variations[1];
  if (!invalid) throw new Error("Fixture sem segunda variação.");
  invalid.priceInCents = null;
  invalid.hasShippingProfile = false;
  const result = prepareMetaCatalog([draft, noImage, formula, partial]);
  assert.deepEqual(
    result.issues.map(({ reasons }) => reasons),
    [["unpublished"], ["image"], ["text"], ["price", "shipping"]],
  );
  assert.equal(result.rows.length, 1);
  assert.doesNotMatch(
    formatMetaCatalogCsv(result.rows),
    /gente-de-madeira|HYPERLINK/u,
  );
});
