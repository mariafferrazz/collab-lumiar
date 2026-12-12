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
  railwayCatalogTarget,
  verifyRailwayCatalogDatabase,
} from "@/lib/server/railway-catalog-database";

export interface RailwayAdminOptions {
  projectId: string | undefined;
  environmentId: string | undefined;
  environmentName: string | undefined;
  marker: string;
  databaseUrl: string;
  authOrigin: string;
  authSecret: string;
  approvedEmail: string;
}

export interface RailwayAdminTarget {
  host: string;
  port: string;
  database: string;
  role: string;
  origin: string;
}

export class RailwayAdminError extends Error {}

export async function provisionFirstRailwayAdmin(
  options: RailwayAdminOptions,
  readInput: () => Promise<RegistrationInput>,
  expected: RailwayAdminTarget,
  environmentLabel: string,
  socket?: postgres.Options["socket"],
): Promise<void> {
  let target: ReturnType<typeof railwayCatalogTarget>;
  let baseURL: string;
  try {
    target = railwayCatalogTarget(options.databaseUrl, options.marker);
    baseURL = normalizeAuthOrigin(options.authOrigin, {
      allowLocalHttp: false,
    });
  } catch {
    throw new RailwayAdminError(
      `Confira o endereço privado do PostgreSQL e a origem HTTPS de ${environmentLabel}.`,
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
    throw new RailwayAdminError(
      "Host privado, banco, papel, SSL ou origem HTTPS divergente do destino aprovado.",
    );
  }
  if (options.authSecret.trim().length < 32) {
    throw new RailwayAdminError(
      `Informe o BETTER_AUTH_SECRET exclusivo de ${environmentLabel}.`,
    );
  }

  const input = validateRegistrationInput(await readInput());
  if (!input.success) throw new RailwayAdminError(input.message);
  const approval = validateEmail(options.approvedEmail);
  if (!approval.success || approval.data !== input.data.email) {
    throw new RailwayAdminError(
      "A autorização individual não corresponde ao e-mail informado.",
    );
  }

  const client = postgres(target.dsn, {
    socket,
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
            throw new RailwayAdminError("TLS ausente.");
          }
        } catch {
          throw new RailwayAdminError(
            `O PostgreSQL não corresponde à identidade, ao SSL ou ao manifesto de ${environmentLabel}.`,
          );
        }
        await transaction.execute(
          sql`LOCK TABLE public."user" IN SHARE ROW EXCLUSIVE MODE`,
        );

        const [state] = await transaction.execute<{ populated: boolean }>(sql`
        SELECT EXISTS (SELECT 1 FROM public."user") AS populated
      `);
        if (state?.populated !== false) {
          throw new RailwayAdminError(
            `A tabela de usuários de ${environmentLabel} precisa estar vazia.`,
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
