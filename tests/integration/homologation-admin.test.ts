import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import dns from "node:dns";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";

import * as schema from "@/db/schema";
import { MemoryAuthEmailTransport } from "@/lib/auth/email";
import { createCollabAuth } from "@/lib/auth/server-factory";
import { resolveDockerExecutable } from "../../scripts/lib/docker-executable.mjs";
import { provisionHomologationAdmin } from "../../scripts/lib/homologation-admin";
import { executeVerifiedMigrations } from "../../scripts/lib/migration-executor";
import { loadVerifiedMigrations } from "../../scripts/lib/migration-manifest.mjs";
import { assertIsolatedTestTarget } from "../../scripts/lib/migration-runner";

async function enableFixtureTls(target: Sql, container: string) {
  const folder = await mkdtemp(path.join(tmpdir(), "collab-admin-tls-"));
  try {
    const gitOpenSsl = path.join(
      process.env.ProgramFiles ?? "",
      "Git/usr/bin/openssl.exe",
    );
    const openssl =
      process.platform === "win32" && existsSync(gitOpenSsl)
        ? gitOpenSsl
        : "openssl";
    const key = path.join(folder, "server.key");
    const cert = path.join(folder, "server.crt");
    execFileSync(
      openssl,
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=admin-fixture.railway.internal",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "pipe", timeout: 20_000 },
    );
    for (const local of [key, cert]) {
      execFileSync(
        resolveDockerExecutable(),
        [
          "exec",
          "-i",
          "--user",
          "postgres",
          container,
          "sh",
          "-ec",
          'umask 077; cat > "$PGDATA/$1"',
          "--",
          path.basename(local),
        ],
        { input: await readFile(local), timeout: 20_000 },
      );
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  await target`ALTER SYSTEM SET ssl = 'on'`;
  await target`SELECT pg_reload_conf()`;
  for (let attempt = 0; attempt < 30; attempt++) {
    const [state] = await target<{ available: boolean }[]>`
      SELECT current_setting('ssl') = 'on' AS available
    `;
    if (state?.available) return;
    await wait(100);
  }
  assert.fail("TLS não iniciou no PostgreSQL descartável.");
}

async function accountState(client: Sql) {
  const [user] = await client<
    {
      id: string;
      role: string;
      email_verified: boolean;
      email: string;
      password: string;
      provider_id: string;
      access_token: string | null;
      refresh_token: string | null;
      id_token: string | null;
      sessions: number;
    }[]
  >`
    SELECT u.id, u.role, u.email_verified, u.email, a.password, a.provider_id,
      a.access_token, a.refresh_token, a.id_token,
      (SELECT count(*)::int FROM "session" s WHERE s.user_id = u.id) AS sessions
    FROM "user" u JOIN account a ON a.user_id = u.id
  `;
  assert.ok(user);
  return user;
}

test("ADMIN inicial em homologação isolada com o mesmo e-mail", async (t) => {
  const local = assertIsolatedTestTarget(
    process.env.DATABASE_ENVIRONMENT,
    process.env.MIGRATION_TARGET,
    process.env.COLLAB_TEST_DATABASE_URL,
  );
  const target = postgres(local.toString(), { prepare: false, onnotice() {} });
  t.after(() => target.end({ timeout: 5 }));

  const [identity] = await target<{ marker: string }[]>`
    SELECT shobj_description(oid, 'pg_database') AS marker
    FROM pg_database WHERE datname = current_database()
  `;
  assert.equal(identity?.marker, "COLLAB_ISOLATED_TEST_DATABASE");
  assert.equal(local.pathname, "/collab_test_catalog");
  const container = process.env.COLLAB_TEST_POSTGRES_CONTAINER_ID;
  assert.ok(container && /^[a-f0-9]{64}$/u.test(container));
  await enableFixtureTls(target, container);
  await target`CREATE DATABASE collab_test_admin_source`;
  const sourceUrl = new URL(local);
  sourceUrl.pathname = "/collab_test_admin_source";
  const source = postgres(sourceUrl.toString(), {
    prepare: false,
    onnotice() {},
  });
  t.after(() => source.end({ timeout: 5 }));

  const migrations = await loadVerifiedMigrations("drizzle");
  for (const [client, applicable] of [
    [target, migrations],
    [source, migrations.slice(0, 2)],
  ] as const) {
    await client.begin(async (tx) => {
      await executeVerifiedMigrations(tx, applicable, {
        raise: (code) => {
          throw new Error(code);
        },
      });
    });
  }
  await target`
    COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_RAILWAY_HOMOLOGACAO_ADMIN_TEST'
  `;

  const privateUrl = new URL(local);
  privateUrl.hostname = "admin-fixture.railway.internal";
  privateUrl.searchParams.set("sslmode", "require");
  const address = local.hostname.replace(/^\[|\]$/gu, "");
  const family = address.includes(":") ? 6 : 4;
  t.mock.method(
    dns,
    "lookup",
    (
      host: string,
      options: { all?: boolean },
      callback: (
        error: null,
        result: string | { address: string; family: number }[],
        family?: number,
      ) => void,
    ) => {
      assert.equal(host, privateUrl.hostname);
      queueMicrotask(() =>
        callback(null, options.all ? [{ address, family }] : address, family),
      );
    },
  );

  const email = "admin-sintetico@collab.example.invalid";
  const previousPassword = `${randomUUID()}A1!`;
  const password = `${randomUUID()}Z2!`;
  const readInput = async () => ({
    name: "Administradora de homologação",
    email: email.toUpperCase(),
    password,
    passwordConfirmation: password,
  });
  const options = {
    projectId: randomUUID(),
    environmentId: randomUUID(),
    environmentName: "homologacao",
    marker: "COLLAB_RAILWAY_HOMOLOGACAO_ADMIN_TEST",
    databaseUrl: privateUrl.toString(),
    authOrigin: "https://auth-homologacao.example.invalid",
    authSecret: randomUUID() + randomUUID(),
    approvedEmail: email,
  };
  const expected = {
    projectId: options.projectId,
    environmentId: options.environmentId,
    marker: options.marker,
    host: privateUrl.hostname,
    port: privateUrl.port,
    database: "collab_test_catalog",
    role: "collab_test_runner",
    origin: options.authOrigin,
  };
  const provision = (changes: Partial<typeof options> = {}) =>
    provisionHomologationAdmin({ ...options, ...changes }, readInput, expected);
  const authFor = (client: Sql, baseURL: string, secret: string) =>
    createCollabAuth({
      database: drizzle({ client, schema }),
      baseURL,
      secret,
      emailTransport: new MemoryAuthEmailTransport(),
      secureCookies: true,
    });
  const sourceOrigin = "https://auth-origem.example.invalid";
  const sourceAuth = authFor(source, sourceOrigin, randomUUID() + randomUUID());
  await sourceAuth.api.createUser({
    body: {
      email,
      name: "Administradora do ambiente de origem",
      password: previousPassword,
      role: "ADMIN",
      data: { emailVerified: true },
    },
  });
  const signIn = (
    auth: ReturnType<typeof authFor>,
    origin: string,
    password: string,
  ) =>
    auth.handler(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ email, password }),
      }),
    );
  assert.equal(
    (await signIn(sourceAuth, sourceOrigin, previousPassword)).status,
    200,
  );
  const original = await accountState(source);
  assert.equal(original.sessions, 1);

  await t.test(
    "recusa destinos, aprovação, TLS e ledger divergentes",
    async () => {
      for (const changes of [
        { projectId: randomUUID() },
        { environmentId: randomUUID() },
        { environmentName: "production" },
        { environmentName: "development" },
        { marker: "COLLAB_RAILWAY_HOMOLOGACAO_DIFERENTE" },
      ]) {
        await assert.rejects(provision(changes), /projeto e o ambiente/u);
      }
      await assert.rejects(
        provision({ approvedEmail: "outra@example.invalid" }),
        /autorização individual/u,
      );
      const wrong = new URL(privateUrl);
      wrong.searchParams.delete("sslmode");
      await assert.rejects(
        provision({ databaseUrl: wrong.toString() }),
        /SSL ou origem HTTPS/u,
      );
      for (const change of [
        { role: "other" },
        { database: "other" },
        { origin: "https://outro.example.invalid" },
        { host: "outra.railway.internal" },
      ]) {
        await assert.rejects(
          provisionHomologationAdmin(options, readInput, {
            ...expected,
            ...change,
          }),
          /SSL ou origem HTTPS/u,
        );
      }
      await target`COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_ISOLATED_TEST_DATABASE'`;
      await assert.rejects(provision(), /identidade, ao SSL ou ao manifesto/u);
      await target`COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_RAILWAY_HOMOLOGACAO_ADMIN_TEST'`;
      const last = migrations.at(-1);
      assert.ok(last);
      const deleted = await target`
      DELETE FROM collab_schema_migrations WHERE migration_id = ${last.id}
      RETURNING *
    `;
      await assert.rejects(provision(), /identidade, ao SSL ou ao manifesto/u);
      assert.equal(deleted.length, 1);
      await target`INSERT INTO collab_schema_migrations ${target(deleted)}`;
      assert.equal((await target`SELECT id FROM "user"`).length, 0);
    },
  );

  await t.test(
    "reverte a conta se falhar a criação da credencial",
    async () => {
      await target`ALTER TABLE account ADD CONSTRAINT fixture_reject_credential CHECK (provider_id <> 'credential')`;
      try {
        await assert.rejects(provision());
        assert.equal((await target`SELECT id FROM "user"`).length, 0);
        assert.equal((await target`SELECT id FROM account`).length, 0);
      } finally {
        await target`ALTER TABLE account DROP CONSTRAINT fixture_reject_credential`;
      }
    },
  );

  await t.test(
    "grava apenas uma conta com concorrência e preserva a origem",
    async () => {
      const attempts = await Promise.allSettled([provision(), provision()]);
      assert.equal(
        attempts.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      assert.equal(
        attempts.filter(({ status }) => status === "rejected").length,
        1,
      );
      const created = await accountState(target);
      assert.equal(created.email, email);
      assert.equal(created.role, "ADMIN");
      assert.equal(created.email_verified, true);
      assert.notEqual(created.id, original.id);
      assert.notEqual(created.password, original.password);
      assert.notEqual(created.password, password);
      assert.equal(created.provider_id, "credential");
      assert.equal(created.access_token, null);
      assert.equal(created.refresh_token, null);
      assert.equal(created.id_token, null);
      assert.equal(created.sessions, 0);
      assert.equal((await target`SELECT id FROM "user"`).length, 1);
      await assert.rejects(provision(), /precisa estar vazia/u);
      assert.deepEqual(await accountState(source), original);
    },
  );

  await t.test(
    "somente a senha nova autentica e o logout revoga a sessão",
    async () => {
      const auth = authFor(target, options.authOrigin, options.authSecret);
      assert.equal(
        (await signIn(auth, options.authOrigin, previousPassword)).status,
        401,
      );
      const login = await signIn(auth, options.authOrigin, password);
      assert.equal(login.status, 200);
      const session = login.headers
        .getSetCookie()
        .find((cookie) => cookie.startsWith("__Secure-collab.session_token="));
      assert.ok(session);
      assert.match(session, /\bSecure\b/u);
      const logout = await auth.handler(
        new Request(`${options.authOrigin}/api/auth/sign-out`, {
          method: "POST",
          headers: {
            origin: options.authOrigin,
            cookie: session.split(";", 1)[0] ?? "",
          },
        }),
      );
      assert.equal(logout.status, 200);
      assert.equal((await accountState(target)).sessions, 0);
      assert.deepEqual(await accountState(source), original);
    },
  );
});
