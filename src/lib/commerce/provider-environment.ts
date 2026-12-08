import {
  RAILWAY_HOMOLOGATION_ENVIRONMENT,
  RAILWAY_HOMOLOGATION_MARKER,
} from "@/lib/catalog/source-config";

export function resolveCommerceProviderMode(
  environment: Record<string, string | undefined>,
): "production" | "test" | null {
  const railway = environment.RAILWAY_ENVIRONMENT_NAME?.trim();
  const homologationDatabase = RAILWAY_HOMOLOGATION_MARKER.test(
    environment.COLLAB_RAILWAY_DATABASE_MARKER?.trim() ?? "",
  );
  const persistedRailway =
    environment.CATALOG_DATA_SOURCE?.trim() === "persisted-railway";

  if (railway === RAILWAY_HOMOLOGATION_ENVIRONMENT) {
    return persistedRailway && homologationDatabase ? "test" : null;
  }
  if (homologationDatabase || (railway && railway !== "production"))
    return null;
  if (environment.NODE_ENV === "production") return "production";
  return railway || persistedRailway ? null : "test";
}
