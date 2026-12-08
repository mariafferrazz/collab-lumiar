import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import {
  AdminBreadcrumbs,
  AdminLoadingState,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { requireAdminSession } from "@/lib/server/auth-session";
import { getTikTokShopAuthorization } from "@/lib/server/tiktok-shop/authorization-runtime";
import { isTikTokShopAuthorizationEnabled } from "@/lib/server/tiktok-shop/authorization-settings";
import { checkTikTokShopStatus, connectTikTokShop } from "./actions";
import { TikTokSynchronizationPanel } from "./synchronization-panel";

export const metadata: Metadata = { title: "TikTok Shop — Administração" };

const statusLabels = {
  active: "Conectada",
  busy: "Operação em andamento",
  disconnected: "Aguardando conexão",
  reconnect: "Precisa reconectar",
  revoked: "Autorização revogada",
};

const messages: Readonly<Record<string, string>> = {
  connected: "Loja conectada ao TikTok Shop.",
  checked: "Status confirmado pelo TikTok Shop.",
  busy: "Já existe uma operação em andamento. Consulte o status em instantes.",
  denied: "A autorização não foi concedida. Inicie a conexão novamente.",
  disabled: "A integração TikTok Shop está desativada.",
  disconnected: "Conecte a loja antes de consultar o status.",
  invalid_state:
    "Sessão de autorização inválida ou expirada. Inicie a conexão novamente.",
  shop_not_found:
    "A autorização não incluiu a loja brasileira configurada para a COLLAB.",
  reconnect: "A autorização precisa ser renovada. Reconecte a loja.",
  unavailable:
    "O TikTok Shop está indisponível ou a configuração precisa ser revisada.",
};

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

type Props = {
  searchParams: Promise<{
    resultado?: string | string[];
    reconciliacao?: string | string[];
  }>;
};

async function readConnection() {
  try {
    return await getTikTokShopAuthorization().status();
  } catch {
    return undefined;
  }
}

async function TikTokShopContent({ searchParams }: Props) {
  await requireAdminSession();
  const { resultado, reconciliacao } = await searchParams;
  const flash =
    typeof resultado === "string" && Object.hasOwn(messages, resultado)
      ? messages[resultado]
      : undefined;
  const enabled = isTikTokShopAuthorizationEnabled();
  const connection = enabled ? await readConnection() : undefined;

  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "TikTok Shop" },
        ]}
      />
      <AdminPageHeader
        eyebrow="Canal de venda"
        title="TikTok Shop"
        description="Gerencie a conexão, os anúncios e a sincronização da loja brasileira da COLLAB."
        action={
          <Link className="button-primary" href="/admin/tiktok-shop/catalogo">
            Gerenciar anúncios
          </Link>
        }
      />
      <div className="flex flex-wrap gap-2">
        <Link className="button-secondary" href="/admin/estoque">
          Estoque por canal
        </Link>
        <Link
          className="button-secondary"
          href="/admin/pedidos?canal=tiktok_shop"
        >
          Pedidos TikTok
        </Link>
        <Link
          className="button-secondary"
          href="/admin/financeiro?canal=tiktok_shop"
        >
          Financeiro TikTok
        </Link>
      </div>
      {flash && (
        <p
          className="rounded-2xl border border-brand/15 bg-surface p-4 text-sm text-brand"
          role="status"
        >
          {flash}
        </p>
      )}
      <section
        className="grid gap-5 rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6"
        aria-labelledby="tiktok-connection"
      >
        <h2 className="font-display text-2xl text-brand" id="tiktok-connection">
          Conexão da loja
        </h2>
        {!connection ? (
          <p className="text-sm text-ink">
            {enabled
              ? "Revise a configuração de autorização no servidor."
              : "A integração TikTok Shop está desativada."}
          </p>
        ) : (
          <>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-bold">Status</dt>
                <dd className="mt-1">
                  <AdminStatusBadge
                    label={statusLabels[connection.state]}
                    status={
                      connection.state === "active"
                        ? "active"
                        : connection.state === "revoked" ||
                            connection.state === "reconnect"
                          ? "inactive"
                          : "draft"
                    }
                  />
                </dd>
              </div>
              <div>
                <dt className="font-bold">Ambiente</dt>
                <dd>
                  {connection.environment === "sandbox"
                    ? "Development Shop"
                    : "Produção"}
                </dd>
              </div>
              <div>
                <dt className="font-bold">Loja</dt>
                <dd>{connection.shopName ?? connection.externalShopId}</dd>
              </div>
              <div>
                <dt className="font-bold">Última confirmação</dt>
                <dd>
                  {connection.checkedAt
                    ? dateTime.format(connection.checkedAt)
                    : "Pendente"}
                </dd>
              </div>
              {connection.refreshExpiresAt && (
                <div>
                  <dt className="font-bold">Validade para renovação</dt>
                  <dd>{dateTime.format(connection.refreshExpiresAt)}</dd>
                </div>
              )}
            </dl>
            <div className="flex flex-wrap gap-3">
              <form action={connectTikTokShop}>
                <button
                  className="button-primary"
                  type="submit"
                  disabled={connection.state === "busy"}
                >
                  {connection.state === "disconnected"
                    ? "Conectar loja"
                    : "Reconectar loja"}
                </button>
              </form>
              <form action={checkTikTokShopStatus}>
                <button className="button-secondary" type="submit">
                  Consultar status
                </button>
              </form>
            </div>
          </>
        )}
      </section>
      <TikTokSynchronizationPanel
        result={typeof reconciliacao === "string" ? reconciliacao : undefined}
      />
    </div>
  );
}

export default function TikTokShopAdminPage(props: Props) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <TikTokShopContent {...props} />
    </Suspense>
  );
}
