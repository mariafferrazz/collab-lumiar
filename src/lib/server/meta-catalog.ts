import "server-only";

import { normalizeAuthOrigin } from "@/lib/auth/auth-url";
import {
  META_CATALOG_ORIGIN,
  prepareMetaCatalog,
} from "@/lib/catalog/meta-catalog";
import { readMetaCatalogProducts } from "@/lib/catalog/public-catalog-repository";
import { resolvePublicCatalogSource } from "@/lib/catalog/source-config";
import { persistedDatabase } from "@/lib/server/catalog";
import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";

export async function getMetaCatalogExport() {
  const source = resolvePublicCatalogSource(process.env);
  if (source === "demo") {
    return {
      state: "blocked",
      reason: "A exportação exige catálogo persistido.",
    } as const;
  }
  let origin: string | undefined;
  try {
    origin = normalizeAuthOrigin(
      getOptionalServerEnvironmentVariable("BETTER_AUTH_URL") ?? "",
      { allowLocalHttp: false },
    );
  } catch {
    origin = undefined;
  }
  if (source !== "persisted-railway" || origin !== META_CATALOG_ORIGIN) {
    return {
      state: "blocked",
      reason:
        "O download exige o catálogo da Railway na origem HTTPS comercial.",
    } as const;
  }
  const database = await persistedDatabase();
  const products = await database.transaction(readMetaCatalogProducts, {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
  return { state: "ready", ...prepareMetaCatalog(products) } as const;
}
