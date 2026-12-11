import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { isUuid } from "@/lib/admin/validation";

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
  if (mode === "--export" || mode === "--export-artist-drafts")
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
  if (mode !== "--export" && mode !== "--export-artist-drafts") {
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
    !["--export", "--export-artist-drafts", "--validate", "--apply"].includes(
      mode,
    ) ||
    extra.length ||
    (mode === "--apply"
      ? !digest || !/^[0-9a-f]{64}$/u.test(digest)
      : mode === "--export-artist-drafts"
        ? !digest || !isUuid(digest)
        : digest !== undefined)
  ) {
    throw new CatalogTransferError(
      "Use catalog:transfer -- --export LOTE, --export-artist-drafts LOTE UUID, --validate LOTE ou --apply LOTE SHA256.",
    );
  }
  if (
    mode === "--apply" &&
    process.env.COLLAB_PRODUCTION_CATALOG_APPROVED_SHA256 !== digest
  ) {
    throw new CatalogTransferError(
      "A aplicação depende de autorização de produção vinculada ao SHA-256 do lote.",
    );
  }
  const directory = await bundleDirectory(name, mode);
  const file = path.join(directory, "catalog.json");
  if (mode === "--export" || mode === "--export-artist-drafts") {
    const bundle = await exportLocalCatalog(
      directory,
      mode === "--export-artist-drafts" ? digest : undefined,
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
