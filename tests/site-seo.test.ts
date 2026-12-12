import assert from "node:assert/strict";
import { test } from "node:test";

import {
  catalogSeoPath,
  isPrivateSeoPath,
  isPublicProduction,
  productStructuredData,
  publicSitemapPaths,
  serializeStructuredData,
  siteRobots,
  siteUrl,
} from "../src/lib/seo/site";
import { SITE_ORIGIN } from "../src/lib/site-origin";

const production = {
  NODE_ENV: "production",
  RAILWAY_ENVIRONMENT_NAME: "production",
  CATALOG_DATA_SOURCE: "persisted-railway",
  BETTER_AUTH_URL: SITE_ORIGIN,
};

test("somente produção comercial anuncia a origem canônica e o sitemap", () => {
  assert.equal(isPublicProduction(production), true);
  const robots = siteRobots(true);
  assert.equal(robots.sitemap, `${SITE_ORIGIN}/sitemap.xml`);
  assert.ok(publicSitemapPaths.includes("/atendimento"));
  for (const environment of [
    {},
    { ...production, NODE_ENV: "development" },
    { ...production, RAILWAY_ENVIRONMENT_NAME: "homologacao" },
    { ...production, RAILWAY_ENVIRONMENT_NAME: "development" },
    { ...production, CATALOG_DATA_SOURCE: "demo" },
    { ...production, CATALOG_DATA_SOURCE: "persisted-local" },
    { ...production, BETTER_AUTH_URL: "https://preview.example.invalid" },
  ]) {
    assert.equal(isPublicProduction(environment), false);
    assert.deepEqual(siteRobots(isPublicProduction(environment)), {
      rules: { userAgent: "*", disallow: "/" },
    });
  }
});

test("admin, conta e operação comercial ficam fora da indexação", () => {
  for (const path of [
    "/admin",
    "/admin/produtos/123/preview",
    "/minha-conta/pedidos",
    "/pagamento/retorno/sucesso",
    "/api/auth/session",
    "/carrinho",
    "/entrar",
    "/cadastro",
    "/media/admin/teste/gallery",
  ])
    assert.ok(isPrivateSeoPath(path), path);
  for (const path of [
    ...publicSitemapPaths,
    "/produtos/peca",
    "/media/public/teste/gallery",
  ]) {
    assert.equal(isPrivateSeoPath(path), false, path);
  }
});

test("JSON-LD de peça pública não cria ofertas nem divulga mídia privada", () => {
  const image = "/media/public/1b8dd165-ef21-4549-9c29-b1bcec8f472d/gallery";
  const data = productStructuredData({
    slug: "peça-lumiar",
    name: "Peça de Lumiar",
    description: "Texto </script><script>exemplo</script>",
    material: "Madeira",
    images: [
      { src: image },
      { src: "/media/admin/1b8dd165-ef21-4549-9c29-b1bcec8f472d/gallery" },
      { src: "//example.invalid/imagem.jpg" },
    ],
  });
  assert.equal(data.url, siteUrl(catalogSeoPath("produtos", "peça-lumiar")));
  assert.equal(data.url, `${SITE_ORIGIN}/produtos/pe%C3%A7a-lumiar`);
  assert.deepEqual(data.image, [`${SITE_ORIGIN}${image}`]);
  assert.ok(!("offers" in data));
  assert.ok(!("price" in data));
  assert.ok(!("availability" in data));
  const serialized = serializeStructuredData(data);
  assert.ok(!serialized.includes("<"));
  assert.deepEqual(JSON.parse(serialized), data);
});
