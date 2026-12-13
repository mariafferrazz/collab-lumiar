import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceProductOrder } from "@/lib/catalog/balanced-order";
import { readPublicProductSearchInput } from "@/lib/catalog/public-query";

function artistProducts(artistId: string, categories: (string | null)[]) {
  return categories.map((categoryId, index) => ({
    id: [artistId, index].join("-"),
    artistId,
    categoryId,
  }));
}

test("cada rodada inclui os artistas com oferta restante sem repetir produtos", () => {
  const products = [
    ...artistProducts("A", Array<string>(16).fill("madeira")),
    ...artistProducts("B", ["cerâmica", "cerâmica", "tecido"]),
    ...artistProducts("C", ["tecido", "madeira"]),
    ...artistProducts("D", [null]),
  ];
  const originalIds = products.map(({ id }) => id);
  const orders = new Set<string>();
  for (const seed of ["00000001", "0000ab12", "00ffee01", "a96a67af"]) {
    const result = balanceProductOrder(products, (item) => item, seed);
    assert.equal(
      new Set(result.slice(0, 4).map(({ artistId }) => artistId)).size,
      4,
    );
    assert.equal(
      new Set(result.slice(4, 7).map(({ artistId }) => artistId)).size,
      3,
    );
    assert.equal(
      new Set(result.slice(7, 9).map(({ artistId }) => artistId)).size,
      2,
    );
    assert.deepEqual(
      result.map(({ id }) => id).sort(),
      [...originalIds].sort(),
    );
    orders.add(result.map(({ id }) => id).join(","));
  }
  assert.ok(orders.size > 1);
  assert.deepEqual(
    products.map(({ id }) => id),
    originalIds,
  );
});

test("alterna categorias quando a oferta permite, inclusive com um único artista", () => {
  const oneArtist = artistProducts("A", [
    "madeira",
    "madeira",
    "madeira",
    "madeira",
    "madeira",
    "cerâmica",
    "cerâmica",
    "cerâmica",
    "cerâmica",
  ]);
  const mixedArtists = [
    ...artistProducts("A", ["madeira"]),
    ...artistProducts("B", ["madeira"]),
    ...artistProducts("C", ["cerâmica"]),
  ];
  for (const products of [oneArtist, mixedArtists]) {
    const ordered = balanceProductOrder(products, (item) => item, "144a00b0");
    assert.equal(ordered.length, products.length);
    for (const [index, product] of ordered.entries()) {
      assert.notEqual(product.categoryId, ordered[index - 1]?.categoryId);
    }
  }
});

test("a mesma sequência mantém as páginas do catálogo estáveis", () => {
  const products = [
    ...artistProducts("A", Array<string>(24).fill("madeira")),
    ...artistProducts("B", Array<string>(9).fill("cerâmica")),
    ...artistProducts("C", Array<string>(4).fill("tecido")),
  ];
  const acrossPages = [0, 12, 24, 36].flatMap((start) =>
    balanceProductOrder(products, (item) => item, "2af4fe02").slice(
      start,
      start + 12,
    ),
  );
  assert.deepEqual(
    acrossPages,
    balanceProductOrder(products, (item) => item, "2af4fe02"),
  );
  assert.equal(new Set(acrossPages.map(({ id }) => id)).size, products.length);
});

test("o catálogo geral mantém filtros, sequência e ordenações explícitas", () => {
  const input = readPublicProductSearchInput(
    {
      q: "  Peça   autoral ",
      artista: "mestres",
      categoria: "madeira",
      disponibilidade: "in-stock",
      ordem: "name-desc",
      pagina: "2",
      sequencia: "c5ba0005",
    },
    "balanced",
  );
  assert.deepEqual(input, {
    query: "Peça autoral",
    artist: "mestres",
    category: "madeira",
    availability: "in-stock",
    sort: "name-desc",
    page: 2,
    pageSize: 12,
    sequence: "c5ba0005",
  });
  assert.equal(
    readPublicProductSearchInput({ ordem: "newest" }, "balanced").sort,
    "newest",
  );
  assert.equal(readPublicProductSearchInput({}, "balanced").sort, "balanced");
  assert.equal(
    readPublicProductSearchInput({ sequencia: "invalida" }, "balanced")
      .sequence,
    undefined,
  );
  assert.equal(
    readPublicProductSearchInput({ ordem: "balanced" }).sort,
    "newest",
  );
});
