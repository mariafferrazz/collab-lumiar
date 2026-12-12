import "server-only";

import type { RegistrationInput } from "@/lib/auth/validation";
import {
  RAILWAY_HOMOLOGATION_ENVIRONMENT,
  RAILWAY_HOMOLOGATION_MARKER,
} from "@/lib/catalog/source-config";
import {
  provisionFirstRailwayAdmin,
  RailwayAdminError,
  type RailwayAdminOptions,
} from "./first-railway-admin";

export { RailwayAdminError as HomologationAdminError };

const approvedTarget = {
  projectId: "0609ea19-1bcd-418e-8491-1864d27d11a7",
  environmentId: "73671de3-f464-4470-b377-7a99fe161ccd",
  marker: "COLLAB_RAILWAY_HOMOLOGACAO_73671DE3",
  host: "postgres-wbha.railway.internal",
  port: "5432",
  database: "railway",
  role: "collab_app_homologacao",
  origin: "https://collab-web-homologacao.up.railway.app",
};

export async function provisionHomologationAdmin(
  options: RailwayAdminOptions,
  readInput: () => Promise<RegistrationInput>,
  expected = approvedTarget,
): Promise<void> {
  if (
    options.projectId !== expected.projectId ||
    options.environmentId !== expected.environmentId ||
    options.environmentName !== RAILWAY_HOMOLOGATION_ENVIRONMENT ||
    options.marker !== expected.marker ||
    !RAILWAY_HOMOLOGATION_MARKER.test(options.marker)
  ) {
    throw new RailwayAdminError(
      "Somente o projeto e o ambiente Railway homologacao aprovados são aceitos.",
    );
  }

  return provisionFirstRailwayAdmin(
    options,
    readInput,
    expected,
    "homologação",
  );
}
