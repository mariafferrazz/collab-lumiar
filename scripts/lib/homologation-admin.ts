import "server-only";

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "@/db/schema";
import { normalizeAuthOrigin } from "@/lib/auth/auth-url";
import { MemoryAuthEmailTransport } from "@/lib/auth/email";
import { AUTH_ROLES } from "@/lib/auth/permissions";
import { createCollabAuth } from "@/lib/auth/server-factory";
import {
  type RegistrationInput,
  validateEmail,
  validateRegistrationInput,
} from "@/lib/auth/validation";
import {
  RAILWAY_HOMOLOGATION_ENVIRONMENT,
  RAILWAY_HOMOLOGATION_MARKER,
} from "@/lib/catalog/source-config";
import {
  railwayCatalogTarget,
  verifyRailwayCatalogDatabase,
} from "@/lib/server/railway-catalog-database";

interface HomologationAdminOptions {
  projectId: string | undefined;
  environmentId: string | undefined;
  environmentName: string | undefined;
  marker: string;
  databaseUrl: string;
  authOrigin: string;
  authSecret: string;
  approvedEmail: string;
}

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

export class HomologationAdminError extends Error {}

export async function provisionHomologationAdmin(
  options: HomologationAdminOptions,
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
    throw new HomologationAdminError(
      "Somente o projeto e o ambiente Railway homologacao aprovados são aceitos.",
    );
  }

  let target: ReturnType<typeof railwayCatalogTarget>;
  let baseURL: string;
  try {
    target = railwayCatalogTarget(options.databaseUrl, options.marker);
    baseURL = normalizeAuthOrigin(options.authOrigin, {
      allowLocalHttp: false,
    });
  } catch {
    throw new HomologationAdminError(
      "Confira o endereço privado do PostgreSQL e a origem HTTPS da homologação.",
    );
  }
  const address = new URL(target.dsn);
  if (
    address.hostname !== expected.host ||
    address.port !== expected.port ||
    target.databaseName !== expected.database ||
    target.user !== expected.role ||
    !["require", "verify-full"].includes(
      address.searchParams.get("sslmode") ?? "",
    ) ||
    baseURL !== expected.origin
  ) {
    throw new HomologationAdminError(
      "Host privado, banco, papel, SSL ou origem HTTPS divergente do destino aprovado.",
    );
  }
  if (options.authSecret.trim().length < 32) {
    throw new HomologationAdminError(
      "Informe o BETTER_AUTH_SECRET exclusivo da homologação.",
    );
  }

  const input = validateRegistrationInput(await readInput());
  if (!input.success) throw new HomologationAdminError(input.message);
  const approval = validateEmail(options.approvedEmail);
  if (!approval.success || approval.data !== input.data.email) {
    throw new HomologationAdminError(
      "A autorização individual não corresponde ao e-mail informado.",
    );
  }

  const client = postgres(target.dsn, {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    await drizzle({ client, schema }).transaction(
      async (transaction) => {
        await transaction.execute(
          sql`SET LOCAL search_path TO public, pg_temp`,
        );
        await transaction.execute(sql`SET LOCAL lock_timeout = '5s'`);
        try {
          await verifyRailwayCatalogDatabase(transaction, target);
          const [connection] = await transaction.execute<{ ssl: boolean }>(sql`
            SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid = pg_backend_pid()
          `);
          if (connection?.ssl !== true) {
            throw new HomologationAdminError("TLS ausente.");
          }
        } catch {
          throw new HomologationAdminError(
            "O PostgreSQL não corresponde à identidade, ao SSL ou ao manifesto da homologação.",
          );
        }
        await transaction.execute(
          sql`LOCK TABLE public."user" IN SHARE ROW EXCLUSIVE MODE`,
        );

        const [state] = await transaction.execute<{ populated: boolean }>(sql`
        SELECT EXISTS (SELECT 1 FROM public."user") AS populated
      `);
        if (state?.populated !== false) {
          throw new HomologationAdminError(
            "A tabela de usuários da homologação precisa estar vazia. Nenhuma conta foi alterada.",
          );
        }

        const auth = createCollabAuth({
          database: transaction,
          baseURL,
          secret: options.authSecret,
          emailTransport: new MemoryAuthEmailTransport(),
          publicSignupEnabled: false,
          secureCookies: true,
        });
        await auth.api.createUser({
          body: {
            name: input.data.name,
            email: input.data.email,
            password: input.data.password,
            role: AUTH_ROLES.admin,
            data: { emailVerified: true },
          },
        });
      },
      { isolationLevel: "read committed" },
    );
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}
