import type { Metadata } from "next";
import { Suspense } from "react";

import {
  AdminBreadcrumbs,
  AdminLoadingState,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import { ChangePasswordForm } from "@/components/admin/change-password-form";
import { requireAdminSession } from "@/lib/server/auth-session";

export const metadata: Metadata = {
  title: "Segurança da conta",
  robots: { index: false, follow: false },
};

async function SecurityContent() {
  await requireAdminSession();
  return (
    <div className="grid gap-4">
      <AdminBreadcrumbs
        items={[{ href: "/admin", label: "Painel" }, { label: "Segurança" }]}
      />
      <AdminPageHeader title="Alterar senha" />
      <div className="max-w-lg rounded-2xl border border-brand/15 bg-surface p-4 sm:p-6">
        <ChangePasswordForm />
      </div>
    </div>
  );
}

export default function AdminSecurityPage() {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <SecurityContent />
    </Suspense>
  );
}
