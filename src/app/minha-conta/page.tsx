import type { Metadata } from "next";
import { Suspense } from "react";

import { AccountDashboard } from "@/components/account/account-dashboard";
import { requireCustomerAccountSession } from "@/lib/server/auth-session";
import { customerAccount } from "@/lib/server/customer-account";

export const metadata: Metadata = {
  title: "Minha conta",
  description: "Área privada da conta na COLLAB LUMIAR.",
};

async function AccountDetails() {
  const session = await requireCustomerAccountSession();
  const [profile, addresses] = await Promise.all([
    customerAccount.profile(session.user.id),
    customerAccount.addresses(session.user.id),
  ]);

  return <AccountDashboard addresses={addresses} profile={profile} />;
}

export default function AccountPage() {
  return (
    <main id="conteudo" className="page-shell py-12 sm:py-20">
      <Suspense
        fallback={
          <p className="rounded-2xl bg-surface p-6 text-muted" role="status">
            Verificando sua sessão…
          </p>
        }
      >
        <AccountDetails />
      </Suspense>
    </main>
  );
}
