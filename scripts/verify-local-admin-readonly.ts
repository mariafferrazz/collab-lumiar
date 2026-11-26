import path from "node:path";

import postgres from "postgres";

import {
  assertLocalAdminEnvironment,
  readLocalAdminEnvironment,
} from "./lib/local-admin-environment";
import { assertLocalAdminDatabaseIdentity } from "./lib/local-admin-migration-runner";
import { loadVerifiedMigrations } from "./lib/migration-manifest.mjs";

async function main() {
  const configuration = await readLocalAdminEnvironment();
  const databaseUrl = assertLocalAdminEnvironment(configuration.environment);
  const migrations = await loadVerifiedMigrations(
    path.resolve(process.cwd(), "drizzle"),
  );
  const client = postgres(databaseUrl.toString(), {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    idle_timeout: 5,
    onnotice: () => undefined,
  });

  try {
    const report = await client.begin(async (transaction) => {
      await transaction.unsafe("SET TRANSACTION READ ONLY");
      const identity = await assertLocalAdminDatabaseIdentity(
        transaction,
        databaseUrl,
      );
      const ledger = await transaction<
        { migration_id: string; checksum_sha256: string }[]
      >`
        SELECT migration_id, btrim(checksum_sha256) AS checksum_sha256
        FROM collab_schema_migrations
        ORDER BY migration_id
      `;
      const admins = await transaction<
        {
          admin_count: number;
          verified_unblocked_count: number;
          credential_count: number;
        }[]
      >`
        SELECT
          count(DISTINCT u.id) FILTER (WHERE u.role = 'ADMIN')::integer AS admin_count,
          count(DISTINCT u.id) FILTER (
            WHERE u.role = 'ADMIN' AND u.email_verified AND NOT u.banned
          )::integer AS verified_unblocked_count,
          count(DISTINCT u.id) FILTER (
            WHERE
              u.role = 'ADMIN'
              AND a.provider_id = 'credential'
              AND a.password IS NOT NULL
              AND length(a.password) > 0
          )::integer AS credential_count
        FROM "user" u
        LEFT JOIN account a ON a.user_id = u.id
      `;
      const counts = await transaction<
        {
          artists: number;
          categories: number;
          products: number;
          sessions: number;
        }[]
      >`
        SELECT
          (SELECT count(*)::integer FROM artists) AS artists,
          (SELECT count(*)::integer FROM categories) AS categories,
          (SELECT count(*)::integer FROM products) AS products,
          (SELECT count(*)::integer FROM session) AS sessions
      `;

      return { identity, ledger, admin: admins[0], counts: counts[0] };
    });

    const minimumBaselineLength = 3;
    if (
      report.ledger.length < minimumBaselineLength ||
      report.ledger.length > migrations.length
    ) {
      throw new Error(
        "O ledger local possui quantidade inesperada de migrations.",
      );
    }
    const expectedLedger = migrations
      .slice(0, report.ledger.length)
      .map(({ id, sha256 }) => ({
        migration_id: id,
        checksum_sha256: sha256,
      }));
    if (JSON.stringify(report.ledger) !== JSON.stringify(expectedLedger)) {
      throw new Error("O ledger local diverge das migrations canônicas.");
    }
    if (
      report.admin?.admin_count !== 1 ||
      report.admin.verified_unblocked_count !== 1 ||
      report.admin.credential_count !== 1
    ) {
      throw new Error(
        "A conta ADMIN local não passou pela auditoria agregada.",
      );
    }

    console.log(
      `[local-admin:verify] PostgreSQL ${report.identity.server_version}; marcador local e conexão por loopback aprovados.`,
    );
    console.log(
      `[local-admin:verify] Ledger canônico aprovado: ${report.ledger
        .map(({ migration_id }) => migration_id)
        .join(", ")}.`,
    );
    const pending = migrations.slice(report.ledger.length).map(({ id }) => id);
    if (pending.length) {
      console.log(
        `[local-admin:verify] Pendente de backup e autorização, sem aplicação automática: ${pending.join(", ")}.`,
      );
    }
    console.log(
      "[local-admin:verify] Uma conta ADMIN verificada, desbloqueada e com credential íntegra.",
    );
    console.log(
      `[local-admin:verify] Contagens preservadas: artistas=${report.counts?.artists ?? 0}, categorias=${report.counts?.categories ?? 0}, produtos=${report.counts?.products ?? 0}; sessões=${report.counts?.sessions ?? 0}.`,
    );
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    `[local-admin:verify] ${
      error instanceof Error ? error.message : "Auditoria local recusada."
    }`,
  );
  process.exitCode = 1;
});
