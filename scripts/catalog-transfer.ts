import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { isUuid } from "@/lib/admin/validation";
import { catalogPromotion } from "./lib/catalog-promotion";

import {
  CatalogTransferError,
  catalogSummary,
  parseCatalogBundle,
  readVerifiedCatalogImage,
  sha256,
} from "./lib/catalog-transfer";
import {
  applyCatalogBundle,
  exportLocalCatalog,
} from "./lib/catalog-transfer-database";

function isWithin(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return (
    !relative ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

const exportModes = [
  "--export",
  "--export-artist-drafts",
  "--export-promotion",
];

async function bundleDirectory(name: string, mode: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/u.test(name))
    throw new CatalogTransferError("Informe um nome simples para o lote.");
  const configured =
    process.env.COLLAB_CATALOG_TRANSFER_ROOT ??
    (process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "COLLAB", "catalog-transfer")
      : "");
  if (
    !path.isAbsolute(configured) ||
    /(?:^|[/\\])OneDrive(?:[^/\\]*)/iu.test(configured)
  ) {
    throw new CatalogTransferError(
      "Use um diretório absoluto e privado fora do Git e do OneDrive.",
    );
  }
  const candidate = path.resolve(configured);
  if (isWithin(process.cwd(), candidate))
    throw new CatalogTransferError("Mantenha o lote fora do repositório.");
  if (exportModes.includes(mode))
    await mkdir(candidate, { recursive: true, mode: 0o700 });
  const root = await realpath(candidate);
  if (
    path.relative(candidate, root) ||
    /(?:^|[/\\])OneDrive(?:[^/\\]*)/iu.test(root)
  ) {
    throw new CatalogTransferError(
      "O diretório de transferência não pode apontar para outro local.",
    );
  }
  const directory = path.join(root, name);
  if (!exportModes.includes(mode)) {
    if (
      path.relative(directory, await realpath(directory)) ||
      path.relative(
        path.join(directory, "images"),
        await realpath(path.join(directory, "images")),
      )
    ) {
      throw new CatalogTransferError(
        "O lote ou suas imagens apontam para fora do diretório protegido.",
      );
    }
  }
  return directory;
}

async function main() {
  const [mode, name, digest, ...extra] = process.argv.slice(2);
  if (
    !mode ||
    !name ||
    ![
      ...exportModes,
      "--validate",
      "--apply",
      "--plan-promotion",
      "--promote",
    ].includes(mode) ||
    extra.length ||
    (mode === "--apply" || mode === "--promote"
      ? !digest || !/^[0-9a-f]{64}$/u.test(digest)
      : mode === "--export-artist-drafts"
        ? !digest || !isUuid(digest)
        : digest !== undefined)
  ) {
    throw new CatalogTransferError(
      "Use catalog:transfer -- --export LOTE, --export-artist-drafts LOTE UUID, --validate LOTE, --apply LOTE SHA256, --export-promotion LOTE, --plan-promotion LOTE ou --promote LOTE SHA256_DA_PREVIA.",
    );
  }
  if (
    (mode === "--apply" || mode === "--promote") &&
    process.env.COLLAB_PRODUCTION_CATALOG_APPROVED_SHA256 !== digest
  ) {
    throw new CatalogTransferError(
      "A aplicação depende de autorização de produção vinculada ao SHA-256 do lote.",
    );
  }
  const directory = await bundleDirectory(name, mode);
  const file = path.join(directory, "catalog.json");
  if (exportModes.includes(mode)) {
    const bundle = await exportLocalCatalog(
      directory,
      mode === "--export-artist-drafts" ? digest : undefined,
      mode === "--export-promotion",
    );
    const bytes = `${JSON.stringify(bundle, null, 2)}\n`;
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
    console.log(
      JSON.stringify({
        mode,
        sha256: sha256(bytes),
        counts: catalogSummary(bundle),
      }),
    );
    return;
  }
  if (!(await lstat(file)).isFile())
    throw new CatalogTransferError(
      "O manifesto precisa ser um arquivo regular.",
    );
  const bytes = await readFile(file);
  const observed = sha256(bytes);
  if (mode === "--plan-promotion" || mode === "--promote") {
    const selectionPath = path.join(directory, "promotion.json");
    if (!(await lstat(selectionPath)).isFile())
      throw new CatalogTransferError(
        "A seleção aprovada deve ser um arquivo regular.",
      );
    const selectionBytes = await readFile(selectionPath);
    const result = await catalogPromotion({
      directory,
      bundle: parseCatalogBundle(JSON.parse(bytes.toString("utf8")), true),
      approval: JSON.parse(selectionBytes.toString("utf8")),
      sourceDigest: observed,
      expected: mode === "--promote" ? digest : undefined,
    });
    console.log(JSON.stringify({ mode, ...result }, null, 2));
    return;
  }
  if (digest && digest !== observed)
    throw new CatalogTransferError(
      "O SHA-256 observado não corresponde ao lote aprovado.",
    );
  const bundle = parseCatalogBundle(JSON.parse(bytes.toString("utf8")));
  for (const image of bundle.images)
    await readVerifiedCatalogImage(directory, image);
  if (mode === "--apply") {
    await applyCatalogBundle(
      directory,
      bundle,
      process.env.COLLAB_PRODUCTION_CATALOG_ADMIN_ID ?? "",
    );
  }
  console.log(
    JSON.stringify({ mode, sha256: observed, counts: catalogSummary(bundle) }),
  );
}

main().catch((error) => {
  console.error(
    error instanceof CatalogTransferError
      ? error.message
      : "Transferência interrompida. Confira o ambiente, o lote e as permissões no terminal privado.",
  );
  process.exitCode = 1;
});
