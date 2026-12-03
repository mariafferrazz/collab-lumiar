import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { hashPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "@/db/schema";
import { MemoryAuthEmailTransport } from "@/lib/auth/email";
import { createCollabAuth } from "@/lib/auth/server-factory";
import { assertIsolatedTestTarget } from "../../scripts/lib/migration-runner";
import { runBrowserJourney } from "./browser-journey.mjs";

const baseURL = "https://collab-e2e.invalid";
const adminEmail = "admin-sintetico@example.invalid";
const customerEmail = "cliente-sintetico@example.invalid";
const legacy = "legada7";
const initial = "abcd12!@";
const next = "novafase29#";
const wrong = "errada1!";

function readCookie(response: Response) {
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .find((value) => value?.startsWith("__Secure-collab.session_token="));
  assert.ok(cookie, "Cookie sintético de sessão ausente.");
  return cookie;
}

test("política, credenciais legadas e alteração via painel em PostgreSQL descartável", {
  skip: !process.env.COLLAB_TEST_DATABASE_URL,
  timeout: 210_000,
}, async () => {
  const url = assertIsolatedTestTarget(
    process.env.DATABASE_ENVIRONMENT,
    process.env.MIGRATION_TARGET,
    process.env.COLLAB_TEST_DATABASE_URL,
  );
  assert.equal(url.hostname, "127.0.0.1");
  assert.notEqual(url.port, "55432");
  const sql = postgres(url.toString(), { max: 3 });
  try {
    const [identity] = await sql<{ marker: string; version: number }[]>`
      SELECT shobj_description(oid, 'pg_database') AS marker, current_setting('server_version_num')::integer AS version
      FROM pg_database WHERE datname = current_database()
    `;
    assert.equal(identity?.marker, "COLLAB_ISOLATED_TEST_DATABASE");
    assert.equal(Math.floor((identity?.version ?? 0) / 10000), 18);
    await sql.file("drizzle/0000_collab_catalog.sql");
    await sql.file("drizzle/0001_collab_auth.sql");

    const sessionSecret = randomBytes(32).toString("base64url");
    const emailTransport = new MemoryAuthEmailTransport();
    const database = drizzle({ client: sql, schema });
    const auth = createCollabAuth({
      database,
      baseURL,
      secret: sessionSecret,
      emailTransport,
      secureCookies: true,
    });
    const signupFixture = createCollabAuth({
      database,
      baseURL,
      secret: sessionSecret,
      emailTransport,
      secureCookies: true,
      publicSignupEnabled: true,
    });

    function request(
      endpoint: string,
      body: Record<string, string>,
      cookie?: string,
      instance = auth,
    ) {
      const headers = new Headers({
        origin: baseURL,
        "content-type": "application/json",
        "x-forwarded-for": "192.0.2.25",
      });
      if (cookie) headers.set("cookie", cookie);
      return instance.handler(
        new Request(`${baseURL}/api/auth${endpoint}`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      );
    }
    const signIn = (email: string, password: string) =>
      request("/sign-in/email", { email, password });
    async function checkSession(cookie: string, expected: string) {
      const session = await auth.api.getSession({
        headers: new Headers({ cookie }),
      });
      assert.equal(session?.user.id, expected);
    }

    const admin = (
      await auth.api.createUser({
        body: {
          email: adminEmail,
          name: "Admin de teste",
          password: initial,
          role: "ADMIN",
          data: { emailVerified: true },
        },
      })
    ).user;
    const customer = (
      await auth.api.createUser({
        body: {
          email: customerEmail,
          name: "Cliente de teste",
          password: initial,
          role: "CUSTOMER",
          data: { emailVerified: true },
        },
      })
    ).user;
    assert.equal(admin.role, "ADMIN");
    await sql`UPDATE "account" SET password = ${await hashPassword(legacy)} WHERE user_id = ${admin.id} AND provider_id = 'credential'`;

    const legacyLogin = await signIn(adminEmail, legacy);
    assert.equal(legacyLogin.status, 200);
    const currentCookie = readCookie(legacyLogin);
    const secondCookie = readCookie(await signIn(adminEmail, legacy));
    const invalidLogin = await signIn(adminEmail, wrong);
    const unknownLogin = await signIn("inexistente@example.invalid", wrong);
    assert.equal(invalidLogin.status, 401);
    assert.equal(unknownLogin.status, 401);
    assert.equal(
      (await invalidLogin.json()).code,
      (await unknownLogin.json()).code,
    );

    const weakSignup = await request(
      "/sign-up/email",
      {
        name: "Novo cliente",
        email: "novo@example.invalid",
        password: "semnumero!",
      },
      undefined,
      signupFixture,
    );
    assert.equal(weakSignup.status, 400);
    assert.equal((await weakSignup.json()).code, "COLLAB_PASSWORD_POLICY");
    const blockedSignup = await request("/sign-up/email", {
      name: "Novo cliente",
      email: "novo@example.invalid",
      password: initial,
    });
    assert.notEqual(blockedSignup.status, 200);
    assert.equal(emailTransport.messages.length, 0);

    const weakChange = await request(
      "/change-password",
      { currentPassword: legacy, newPassword: "semnumero!" },
      currentCookie,
    );
    assert.equal(weakChange.status, 400);
    assert.equal((await weakChange.json()).code, "COLLAB_PASSWORD_POLICY");
    const unauthorizedChange = await request("/change-password", {
      currentPassword: legacy,
      newPassword: initial,
    });
    assert.notEqual(unauthorizedChange.status, 200);
    const wrongChange = await request(
      "/change-password",
      { currentPassword: wrong, newPassword: initial },
      currentCookie,
    );
    assert.equal(wrongChange.status, 400);
    assert.equal((await wrongChange.json()).code, "INVALID_PASSWORD");

    await auth.api.changePassword({
      headers: new Headers({ cookie: currentCookie }),
      body: {
        currentPassword: legacy,
        newPassword: initial,
        revokeOtherSessions: false,
      },
    });
    await checkSession(currentCookie, admin.id);
    await checkSession(secondCookie, admin.id);
    assert.equal((await signIn(adminEmail, legacy)).status, 401);
    assert.equal((await signIn(adminEmail, initial)).status, 200);

    const recovery = await request("/request-password-reset", {
      email: customerEmail,
      redirectTo: "/redefinir-senha",
    });
    assert.equal(recovery.status, 200);
    assert.equal(emailTransport.messages.length, 1);
    const token = new URL(emailTransport.messages[0].actionUrl).pathname
      .split("/")
      .at(-1);
    assert.ok(token);
    const weakReset = await request("/reset-password", {
      token,
      newPassword: "semnumero!",
    });
    assert.equal(weakReset.status, 400);
    assert.equal((await weakReset.json()).code, "COLLAB_PASSWORD_POLICY");
    assert.equal(
      (await request("/reset-password", { token, newPassword: next })).status,
      200,
    );
    const customerCookie = readCookie(await signIn(customerEmail, next));

    if (process.env.COLLAB_E2E_BROWSER) {
      await runBrowserJourney({
        databaseUrl: url.toString(),
        sessionSecret,
        passwordFlow: {
          customerCookie,
          adminCookie: currentCookie,
          legacyPassword: legacy,
          browserPassword: initial,
          nextPassword: next,
          wrongPassword: wrong,
        },
      });
      await checkSession(currentCookie, admin.id);
      await checkSession(secondCookie, admin.id);
      await checkSession(customerCookie, customer.id);
      const after = await sql<
        { password: string }[]
      >`SELECT password FROM "account" WHERE user_id = ${admin.id} AND provider_id = 'credential'`;
      assert.ok(
        after[0]?.password && after[0].password !== next,
        "O banco deve armazenar somente hash.",
      );
      assert.equal((await signIn(adminEmail, next)).status, 200);
    }
  } finally {
    await sql.end();
  }
});
