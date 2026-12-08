import "server-only";

import { inArray, or } from "drizzle-orm";

import { shippingProfiles } from "@/db/schema/logistics";
import { resolveCommerceProviderMode } from "@/lib/commerce/provider-environment";
import { validateCommerceState } from "@/lib/commerce/validation";
import { publicCatalog } from "@/lib/server/catalog";
import {
  assertConfiguredRailwayDatabase,
  database,
} from "@/lib/server/database";
import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";
import {
  MelhorEnvioClient,
  type MelhorEnvioEnvironment,
  MelhorEnvioError,
  type OAuthTokenStore,
  type OAuthTokens,
} from "@/lib/shipping/melhor-envio-client";
import {
  aggregateShippingOptions,
  buildShippingVolumes,
  type ShippingLineForQuote,
  type ShippingProfileForQuote,
} from "@/lib/shipping/packing";
import { normalizeBrazilianPostalCode } from "@/lib/shipping/validation";
import type {
  ShippingQuoteRequest,
  ShippingQuoteResponse,
} from "@/types/shipping";

const QUOTE_VALIDITY_MILLISECONDS = 10 * 60 * 1000;

export class ShippingQuoteError extends Error {
  constructor(
    public readonly code:
      | "CONFIGURATION_ERROR"
      | "ITEM_UNAVAILABLE"
      | "PROFILE_MISSING"
      | "PROVIDER_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "ShippingQuoteError";
  }
}

class EnvironmentTokenStore implements OAuthTokenStore {
  readonly canSave = false;

  async load(): Promise<OAuthTokens> {
    const accessToken = getOptionalServerEnvironmentVariable(
      "MELHOR_ENVIO_ACCESS_TOKEN",
    );
    const refreshToken = getOptionalServerEnvironmentVariable(
      "MELHOR_ENVIO_REFRESH_TOKEN",
    );
    if (!accessToken || !refreshToken) {
      throw new MelhorEnvioError(
        "CONFIGURATION_ERROR",
        "A autorização do Melhor Envio ainda não foi configurada.",
      );
    }
    return { accessToken, refreshToken };
  }

  async save(): Promise<void> {
    throw new MelhorEnvioError(
      "TOKEN_STORAGE_REQUIRED",
      "Configure armazenamento seguro para persistir tokens renovados.",
    );
  }
}

function environment(): MelhorEnvioEnvironment {
  const value = getOptionalServerEnvironmentVariable(
    "MELHOR_ENVIO_ENVIRONMENT",
  );
  if (value !== "sandbox" && value !== "production") {
    throw new ShippingQuoteError(
      "CONFIGURATION_ERROR",
      "O ambiente do Melhor Envio ainda não foi configurado.",
    );
  }
  if (
    (value === "sandbox" ? "test" : "production") !==
    resolveCommerceProviderMode(process.env)
  ) {
    throw new ShippingQuoteError(
      "CONFIGURATION_ERROR",
      "O ambiente do Melhor Envio não corresponde ao ambiente da aplicação.",
    );
  }
  return value;
}

function requiredConfiguration(name: string, label: string): string {
  const value = getOptionalServerEnvironmentVariable(name);
  if (!value) {
    throw new ShippingQuoteError(
      "CONFIGURATION_ERROR",
      `${label} ainda não foi configurado.`,
    );
  }
  return value;
}

function createClient() {
  return new MelhorEnvioClient(
    {
      environment: environment(),
      clientId: requiredConfiguration(
        "MELHOR_ENVIO_CLIENT_ID",
        "O cliente OAuth do Melhor Envio",
      ),
      clientSecret: requiredConfiguration(
        "MELHOR_ENVIO_CLIENT_SECRET",
        "O segredo OAuth do Melhor Envio",
      ),
      redirectUri: getOptionalServerEnvironmentVariable(
        "MELHOR_ENVIO_REDIRECT_URI",
      ),
      appName: requiredConfiguration(
        "MELHOR_ENVIO_APP_NAME",
        "O nome técnico da aplicação",
      ),
      technicalEmail: requiredConfiguration(
        "MELHOR_ENVIO_TECHNICAL_EMAIL",
        "O e-mail técnico da aplicação",
      ),
    },
    new EnvironmentTokenStore(),
  );
}

async function shippingLines(
  input: ShippingQuoteRequest,
): Promise<ShippingLineForQuote[]> {
  if (publicCatalog.source() === "demo") {
    throw new ShippingQuoteError(
      "CONFIGURATION_ERROR",
      "A cotação exige o catálogo persistido da COLLAB.",
    );
  }
  const productIds = [
    ...new Set(input.items.map(({ productId }) => productId)),
  ];
  const products = await publicCatalog.commerceProductsByIds(productIds);
  const validated = validateCommerceState(
    { cart: input.items, favoriteProductIds: [] },
    products,
  );
  if (
    validated.cart.some(
      (line) =>
        line.status !== "available" ||
        line.quantity !== line.requestedQuantity ||
        line.unitPriceInCents === null,
    )
  ) {
    throw new ShippingQuoteError(
      "ITEM_UNAVAILABLE",
      "Revise a disponibilidade dos itens antes de calcular o frete.",
    );
  }
  return attachShippingProfiles(
    database,
    validated.cart.map((line) => ({
      productId: line.productId,
      variationId: line.variationId,
      quantity: line.quantity,
      unitPriceInCents: line.unitPriceInCents,
    })),
  );
}

export async function attachShippingProfiles(
  db: Pick<typeof database, "select">,
  items: Array<
    Omit<ShippingLineForQuote, "profile" | "unitPriceInCents"> & {
      unitPriceInCents: number | null;
    }
  >,
): Promise<ShippingLineForQuote[]> {
  const productIds = [...new Set(items.map(({ productId }) => productId))];
  const variationIds = [
    ...new Set(items.map(({ variationId }) => variationId)),
  ];
  const rows = await db
    .select({
      productId: shippingProfiles.productId,
      variationId: shippingProfiles.variationId,
      itemWeightGrams: shippingProfiles.itemWeightGrams,
      packageWeightGrams: shippingProfiles.packageWeightGrams,
      packageHeightCm: shippingProfiles.packageHeightCm,
      packageWidthCm: shippingProfiles.packageWidthCm,
      packageLengthCm: shippingProfiles.packageLengthCm,
      shipsSeparately: shippingProfiles.shipsSeparately,
      unitsPerPackage: shippingProfiles.unitsPerPackage,
    })
    .from(shippingProfiles)
    .where(
      or(
        inArray(shippingProfiles.productId, productIds),
        inArray(shippingProfiles.variationId, variationIds),
      ),
    );
  const productProfiles = new Map<string, ShippingProfileForQuote>();
  const variationProfiles = new Map<string, ShippingProfileForQuote>();
  for (const row of rows) {
    if (row.variationId) variationProfiles.set(row.variationId, row);
    if (row.productId) productProfiles.set(row.productId, row);
  }
  return items.map((item) => {
    const profile =
      variationProfiles.get(item.variationId) ??
      productProfiles.get(item.productId);
    if (!profile || item.unitPriceInCents === null) {
      throw new ShippingQuoteError(
        "PROFILE_MISSING",
        "Um item ainda não possui embalagem aprovada para envio.",
      );
    }
    return { ...item, unitPriceInCents: item.unitPriceInCents, profile };
  });
}

export async function quoteKnownMelhorEnvioPackage(
  input: Parameters<MelhorEnvioClient["quote"]>[0],
) {
  const client = createClient();
  await assertConfiguredRailwayDatabase();
  return client.quote(input);
}

export async function quoteShipping(
  input: ShippingQuoteRequest,
): Promise<ShippingQuoteResponse> {
  const originPostalCode = normalizeBrazilianPostalCode(
    requiredConfiguration("MELHOR_ENVIO_ORIGIN_POSTAL_CODE", "O CEP de origem"),
  );
  const destinationPostalCode = normalizeBrazilianPostalCode(input.postalCode);
  const volumes = buildShippingVolumes(await shippingLines(input));
  try {
    const providerOptions = await quoteKnownMelhorEnvioPackage({
      originPostalCode,
      destinationPostalCode,
      volumes,
    });
    const options = aggregateShippingOptions([
      { packageCount: volumes.length, options: providerOptions },
    ]);
    if (!options.length) {
      throw new ShippingQuoteError(
        "PROVIDER_UNAVAILABLE",
        "Nenhuma modalidade de entrega está disponível para este CEP.",
      );
    }
    const quotedAt = new Date();
    return {
      destinationPostalCode,
      quotedAt: quotedAt.toISOString(),
      expiresAt: new Date(
        quotedAt.getTime() + QUOTE_VALIDITY_MILLISECONDS,
      ).toISOString(),
      requiresRevalidation: true,
      options,
    };
  } catch (error) {
    if (error instanceof ShippingQuoteError) throw error;
    throw new ShippingQuoteError(
      "PROVIDER_UNAVAILABLE",
      error instanceof MelhorEnvioError
        ? error.message
        : "Não foi possível consultar o frete agora.",
    );
  }
}
