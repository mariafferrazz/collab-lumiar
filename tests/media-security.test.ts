import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

const root = process.cwd();
const source = (file: string) => readFile(path.join(root, file), "utf8");

describe("fronteiras de segurança da mídia", () => {
  it("exige ADMIN e mesma origem para upload, alteração e remoção", async () => {
    const [upload, mutation, authorization] = await Promise.all([
      source("src/app/api/admin/media/upload/route.ts"),
      source("src/app/api/admin/media/[assetId]/route.ts"),
      source("src/lib/server/media/http.ts"),
    ]);
    assert.match(upload, /assertSameOrigin\(request\)/u);
    assert.match(upload, /requireAdminApiSession\(\)/u);
    assert.match(mutation, /assertSameOrigin\(request\)/u);
    assert.match(mutation, /requireAdminApiSession\(\)/u);
    assert.match(authorization, /hasAdminRole\(session\.user\.role\)/u);
    assert.match(authorization, /AUTHENTICATION_REQUIRED/u);
    assert.match(authorization, /ADMIN_REQUIRED/u);
  });

  it("revalida publicação e atividade antes da entrega pública", async () => {
    const [publicRoute, repository, catalog] = await Promise.all([
      source("src/app/media/public/[assetId]/[variant]/route.ts"),
      source("src/lib/server/media/repository.ts"),
      source("src/lib/catalog/public-catalog-repository.ts"),
    ]);
    assert.match(publicRoute, /access: "public"/u);
    assert.match(
      repository,
      /resolvePublicCatalogSource\(process\.env\) === "persisted-local"/u,
    );
    assert.match(repository, /COLLAB_LOCAL_DEVELOPMENT_DATABASE/u);
    assert.match(
      repository,
      /\$\{products\.publicationStatus\} = 'published'/u,
    );
    assert.match(repository, /\$\{products\.publishedAt\} IS NOT NULL/u);
    assert.match(
      catalog,
      /const visibleLocalProduct = requiredCondition\(\s*and\(\s*eq\(artists\.isActive, true\),\s*inArray\(products\.publicationStatus, \["draft", "published"\]\)/u,
    );
    assert.match(repository, /public_artist\.is_active = true/u);
    assert.match(repository, /eq\(mediaAssets\.status, "ready"\)/u);
  });

  it("mantém armazenamento e credenciais exclusivamente no servidor", async () => {
    const [storage, environment, example] = await Promise.all([
      source("src/lib/server/media/storage.ts"),
      source("src/lib/server/env.ts"),
      source(".env.example"),
    ]);
    assert.match(storage, /^import "server-only";/u);
    assert.match(storage, /getRequiredServerEnvironmentVariable/u);
    assert.match(storage, /parsedEndpoint\.hostname !== "127\.0\.0\.1"/u);
    assert.match(environment, /MEDIA_S3_SECRET_ACCESS_KEY/u);
    assert.doesNotMatch(example, /MEDIA_.*=.+/u);
    assert.doesNotMatch(`${storage}${environment}`, /NEXT_PUBLIC_/u);
  });

  it("não usa chave de objeto vinda da URL", async () => {
    const [publicRoute, repository] = await Promise.all([
      source("src/app/media/public/[assetId]/[variant]/route.ts"),
      source("src/lib/server/media/repository.ts"),
    ]);
    assert.match(publicRoute, /\[assetId\]\/\[variant\]/u);
    assert.doesNotMatch(publicRoute, /objectKey.*params|searchParams/iu);
    assert.match(repository, /objectKey: mediaVariants\.objectKey/u);
    assert.match(repository, /readMediaVariant/u);
  });
});
