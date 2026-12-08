import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import {
  AdminBreadcrumbs,
  AdminLoadingState,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import { isUuid } from "@/lib/admin/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { database } from "@/lib/server/database";
import { readStockChannels } from "@/lib/server/multichannel-stock";
import {
  isTikTokShopAuthorizationEnabled,
  isTikTokStockSyncEnabled,
  readTikTokShopTarget,
} from "@/lib/server/tiktok-shop/authorization-settings";
import { submitStockChannel } from "./actions";

export const metadata: Metadata = {
  title: "Estoque por canal — Administração",
};
const section = "grid gap-4 rounded-2xl border border-brand/12 bg-surface p-5";
const field =
  "max-w-full rounded-lg border border-brand/25 bg-surface px-3 py-2";
const channelState = {
  pending_publish: "Separado do site",
  live: "Sincronizado",
  pending_drain: "Aguardando zerar no TikTok",
  drained: "Aguardando conferência",
  review: "Em revisão",
  closed: "Encerrado",
} as const;
const issues: Record<string, string> = {
  OTHER_WAREHOUSE: "Há saldo ou reservas em outro armazém TikTok.",
  EXCEEDS_ALLOCATION: "O saldo remoto ultrapassa a alocação local.",
  SALE_OR_EXTERNAL_CHANGE:
    "O saldo remoto diminuiu. Confira vendas e ajustes no Seller Center.",
  REMOTE_REOPENED:
    "O TikTok voltou a oferecer saldo. Confira antes de encerrar.",
  REMOTE_COMMITMENTS: "Ainda há reservas de clientes no TikTok.",
  PREEXISTING_REMOTE_STOCK:
    "O anúncio já tinha saldo ou reservas. Confira antes de sincronizar.",
  WAREHOUSE_UNAVAILABLE: "O armazém informado está indisponível para envio.",
  UNCERTAIN_PUBLISH:
    "O resultado do envio é incerto. Confira o saldo remoto e solicite zerar.",
  SYNC_FAILED: "Falha na sincronização. Consulte o estoque no Seller Center.",
  REVIEW_REQUIRED: "Confira o saldo antes de liberar novas unidades.",
  AFTER_SALE_REVIEW: "Confira o saldo no TikTok após a vistoria de pós-venda.",
};
const movementKinds: Record<string, string> = {
  opening: "Saldo de abertura",
  site_available: "Saldo livre do site",
  site_reserved: "Reserva do site",
  site_released: "Liberação de reserva",
  site_expired: "Reserva expirada",
  site_consumed: "Baixa de reserva",
  tiktok_allocated: "Alocação TikTok",
  tiktok_settled: "Fechamento TikTok",
  tiktok_reserved: "Reserva TikTok",
  tiktok_released: "Liberação de reserva TikTok",
  tiktok_order_consumed: "Baixa de pedido TikTok",
  tiktok_return_restocked: "Reposição por devolução TikTok",
  tiktok_after_sale_unfit: "Baixa de item sem condição de venda",
};
const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

function CommandFields({
  variationId,
  intent,
}: {
  variationId: string;
  intent: string;
}) {
  return (
    <>
      <input type="hidden" name="variationId" value={variationId} />
      <input type="hidden" name="commandId" value={randomUUID()} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ mensagem?: string }>;
};

async function StockChannelsContent({ params, searchParams }: Props) {
  await requireAdminSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { mensagem } = await searchParams;
  let target: ReturnType<typeof readTikTokShopTarget> | undefined;
  if (isTikTokShopAuthorizationEnabled()) {
    try {
      target = readTikTokShopTarget();
    } catch {
      return (
        <p className={section}>Revise a configuração da loja TikTok Shop.</p>
      );
    }
  }
  const current = await readStockChannels(database, id, target).catch(
    () => undefined,
  );
  if (!current)
    return (
      <p className={section}>
        O estoque multicanal depende da migração do PostgreSQL.
      </p>
    );
  const { balance, variation, allocation, mapping, movements } = current;
  if (!balance || !variation) notFound();
  const held = allocation?.held_quantity ?? 0;
  const drained =
    allocation?.state === "drained" &&
    !allocation.divergence &&
    !Number(balance.tiktok_reserved ?? 0);
  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Estoque", href: "/admin/estoque" },
          { label: variation.sku },
        ]}
      />
      <AdminPageHeader
        title={variation.name}
        eyebrow="Estoque por canal"
        description={variation.sku}
      />
      {typeof mensagem === "string" && (
        <p className={section} role="status">
          {mensagem.slice(0, 240)}
        </p>
      )}
      <section className={section} aria-labelledby="stock-positions">
        <h2 id="stock-positions" className="font-display text-2xl text-brand">
          Saldos
        </h2>
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt>Físico contabilizado</dt>
            <dd className="font-bold">{balance.physical_quantity}</dd>
          </div>
          <div>
            <dt>Livre no site</dt>
            <dd className="font-bold">{balance.site_available}</dd>
          </div>
          <div>
            <dt>Reservado no site</dt>
            <dd className="font-bold">{balance.site_reserved}</dd>
          </div>
          <div>
            <dt>Retido para TikTok</dt>
            <dd className="font-bold">{balance.tiktok_held}</dd>
          </div>
          {balance.tiktok_reserved !== undefined && (
            <>
              <div>
                <dt>Reservado em pedidos TikTok</dt>
                <dd className="font-bold">{balance.tiktok_reserved}</dd>
              </div>
              <div>
                <dt>Livre na alocação TikTok</dt>
                <dd className="font-bold">{balance.tiktok_available}</dd>
              </div>
            </>
          )}
        </dl>
        <form
          action={submitStockChannel}
          className="flex flex-wrap items-end gap-3"
        >
          <CommandFields variationId={id} intent="policy" />
          <label className="grid gap-1 text-sm">
            Alocação
            <select
              className={field}
              name="exclusive"
              defaultValue={balance.exclusive_channel ?? "shared"}
              disabled={balance.exclusive_channel === "tiktok_shop"}
            >
              <option value="shared">Por quantidades</option>
              <option value="site">Peça única exclusiva do site</option>
              {balance.exclusive_channel === "tiktok_shop" && (
                <option value="tiktok_shop">
                  Peça única exclusiva do TikTok
                </option>
              )}
            </select>
          </label>
          <button
            className="button-secondary"
            type="submit"
            disabled={balance.exclusive_channel === "tiktok_shop"}
          >
            Salvar alocação
          </button>
        </form>
      </section>
      <section className={section} aria-labelledby="tts-stock">
        <h2 id="tts-stock" className="font-display text-2xl text-brand">
          TikTok Shop
        </h2>
        {!isTikTokStockSyncEnabled() && (
          <p className="text-sm">A sincronização externa está pausada.</p>
        )}
        {held > 0 && allocation ? (
          <>
            <p>{channelState[allocation.state]}</p>
            {allocation.divergence && (
              <p className="text-sm" role="status">
                {issues[allocation.divergence] ??
                  "Confira a divergência no Seller Center."}
              </p>
            )}
            <dl className="grid gap-2 text-sm sm:grid-cols-3">
              <div>
                <dt>Disponível no TikTok</dt>
                <dd>
                  {allocation.observed_available ?? "Aguardando consulta"}
                </dd>
              </div>
              <div>
                <dt>Reservado no TikTok</dt>
                <dd>
                  {allocation.observed_committed ?? "Aguardando consulta"}
                </dd>
              </div>
              <div>
                <dt>Última consulta</dt>
                <dd>
                  {allocation.observed_at
                    ? dateTime.format(new Date(allocation.observed_at))
                    : "Pendente"}
                </dd>
              </div>
            </dl>
            <form action={submitStockChannel}>
              <CommandFields variationId={id} intent="drain" />
              <input
                type="hidden"
                name="allocationId"
                value={allocation.allocation_id}
              />
              <button
                className="button-secondary"
                type="submit"
                disabled={
                  !!allocation.claim_id || allocation.state === "pending_drain"
                }
              >
                Solicitar saída de venda no TikTok
              </button>
            </form>
            {drained && (
              <form action={submitStockChannel} className="grid gap-3">
                <CommandFields variationId={id} intent="settle" />
                <input
                  type="hidden"
                  name="allocationId"
                  value={allocation.allocation_id}
                />
                <p className="text-sm">
                  Confira as vendas no Seller Center. A quantidade restante
                  volta ao saldo livre do site após a confirmação.
                </p>
                <label className="grid gap-1 text-sm">
                  Unidades vendidas ainda sem baixa
                  <input
                    className={field}
                    type="number"
                    name="sold"
                    min="0"
                    max={held}
                    step="1"
                    required
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  Referência da conferência
                  <input
                    className={field}
                    name="evidence"
                    minLength={5}
                    maxLength={200}
                    required
                  />
                </label>
                <div>
                  <button
                    className="button-primary"
                    type="submit"
                    disabled={!!allocation.claim_id}
                  >
                    Encerrar alocação
                  </button>
                </div>
              </form>
            )}
          </>
        ) : mapping ? (
          <form action={submitStockChannel} className="grid gap-3">
            <CommandFields variationId={id} intent="allocate" />
            <label className="grid gap-1 text-sm">
              Unidades para o TikTok
              <input
                className={field}
                type="number"
                name="quantity"
                min="1"
                max={Math.min(balance.site_available, 999999)}
                step="1"
                required
              />
            </label>
            <label className="grid gap-1 text-sm">
              ID do armazém
              <input
                className={field}
                name="warehouseId"
                inputMode="numeric"
                defaultValue={mapping.warehouse ?? undefined}
                required
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="single" /> Peça única exclusiva do
              TikTok
            </label>
            <div>
              <button
                className="button-primary"
                type="submit"
                disabled={balance.site_available < 1}
              >
                Separar unidades
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm">
            Vincule o SKU a um anúncio de uma loja TikTok Shop ativa para alocar
            unidades.
          </p>
        )}
      </section>
      <section className={section} aria-labelledby="stock-movement">
        <h2 id="stock-movement" className="font-display text-2xl text-brand">
          Movimentações
        </h2>
        {movements.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Movimento</th>
                  <th>Site livre</th>
                  <th>Site reservado</th>
                  <th>Retido TikTok</th>
                  {balance.tiktok_reserved !== undefined && (
                    <th>TikTok reservado</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-brand/10">
                {movements.map((movement) => (
                  <tr key={movement.id}>
                    <td className="py-2">
                      {dateTime.format(new Date(movement.created_at))}
                    </td>
                    <td>
                      {movementKinds[movement.kind]}
                      {movement.evidence ? ` · ${movement.evidence}` : ""}
                    </td>
                    <td>{movement.site_available_delta}</td>
                    <td>{movement.site_reserved_delta}</td>
                    <td>{movement.tiktok_held_delta}</td>
                    {balance.tiktok_reserved !== undefined && (
                      <td>{movement.tiktok_reserved_delta ?? "0"}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm">Nenhuma movimentação registrada.</p>
        )}
      </section>
    </div>
  );
}

export default function StockChannelsPage(props: Props) {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <StockChannelsContent {...props} />
    </Suspense>
  );
}
