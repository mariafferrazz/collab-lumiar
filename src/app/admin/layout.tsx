import { Suspense } from "react";

import { AdminShell } from "@/components/admin/admin-shell";
import { AdminLoadingState } from "@/components/admin/admin-ui";
import { AdminUnsavedChanges } from "@/components/admin/admin-unsaved-changes";
import { LocalDevelopmentBanner } from "@/components/layout/local-development-banner";
import { requireAdminSession } from "@/lib/server/auth-session";

// Rotas com sessão e banco são deliberadamente bloqueantes no Next.js 16.
export const instant = false;

async function ProtectedAdminShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireAdminSession();
  return (
    <>
      <LocalDevelopmentBanner />
      <AdminUnsavedChanges>
        <AdminShell userName={session.user.name}>{children}</AdminShell>
      </AdminUnsavedChanges>
    </>
  );
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <ProtectedAdminShell>{children}</ProtectedAdminShell>
    </Suspense>
  );
}
