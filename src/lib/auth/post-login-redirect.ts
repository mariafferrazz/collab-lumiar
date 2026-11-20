import { hasAdminRole } from "@/lib/auth/permissions";
import { normalizeInternalRedirect } from "@/lib/auth/validation";

const ADMIN_HOME = "/admin";
const CUSTOMER_HOME = "/minha-conta";

function isAdminDestination(destination: string): boolean {
  const pathname = new URL(destination, "https://collab.invalid").pathname;

  return pathname === ADMIN_HOME || pathname.startsWith(`${ADMIN_HOME}/`);
}

export function readAuthenticatedRole(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || !("role" in value)) {
    return undefined;
  }

  return typeof value.role === "string" ? value.role : undefined;
}

export function resolvePostLoginRedirect(
  role: string | null | undefined,
  candidate: string | null | undefined,
): string {
  const isAdministrator = hasAdminRole(role);
  const fallback = isAdministrator ? ADMIN_HOME : CUSTOMER_HOME;
  const destination = normalizeInternalRedirect(candidate, fallback);

  if (!isAdministrator && isAdminDestination(destination)) {
    return CUSTOMER_HOME;
  }

  return destination;
}
