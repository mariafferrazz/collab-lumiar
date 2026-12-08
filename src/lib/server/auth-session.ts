import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { hasAdminRole, hasCustomerAccountRole } from "@/lib/auth/permissions";
import { normalizeInternalRedirect } from "@/lib/auth/validation";
import { auth } from "@/lib/server/auth";
import { assertConfiguredRailwayDatabase } from "@/lib/server/database";

export const readSession = cache(async () => {
  const requestHeaders = await headers();
  await assertConfiguredRailwayDatabase();
  return auth.api.getSession({ headers: requestHeaders });
});

export async function requireSession(nextPath = "/minha-conta") {
  const session = await readSession();

  if (!session) {
    const next = normalizeInternalRedirect(nextPath);
    redirect(`/entrar?next=${encodeURIComponent(next)}`);
  }

  return session;
}

export async function requireAdminSession() {
  const session = await requireSession("/admin");

  if (!hasAdminRole(session.user.role)) {
    redirect("/minha-conta?acesso=negado");
  }

  return session;
}

export async function requireCustomerAccountSession() {
  const session = await requireSession("/minha-conta");

  if (!hasCustomerAccountRole(session.user.role)) {
    redirect("/?acesso=negado");
  }

  return session;
}
