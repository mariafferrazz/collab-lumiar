import Link from "next/link";
import { AdminMetricCard, AdminStatusBadge } from "@/components/admin/admin-ui";
import { database } from "@/lib/server/database";
import {
  canRequestTikTokReconciliation,
  configuredAdminTikTokTarget,
  isRequestableReconciliation,
  readTikTokAdminOverview,
  reconciliationLabels,
} from "@/lib/server/tiktok-shop/admin-dashboard";
import { isTikTokReconciliationEnabled } from "@/lib/server/tiktok-shop/authorization-settings";
import { requestTikTokReconciliation } from "./actions";

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

const issues: Record<string, string> = {
  RECONNECT_REQUIRED: "Reconecte a loja para retomar as consultas.",
  RECONCILIATION_INTERRUPTED: "A execução foi interrompida e aguarda retomada.",
  TIKTOK_AUTHENTICATION: "Confira a conexão e as permissões do aplicativo.",
  TIKTOK_RATE_LIMITED: "Aguardando liberação do limite de consultas do TikTok.",
  TIKTOK_UNAVAILABLE: "O TikTok Shop está temporariamente indisponível.",
  TIKTOK_NETWORK: "Falha temporária de comunicação com o TikTok.",
  TIKTOK_TIMEOUT: "A consulta ao TikTok excedeu o tempo limite.",
  TIKTOK_REJECTED:
    "O TikTok recusou a consulta. Confira a operação no Seller Center.",
  TIKTOK_PAGINATION: "A lista retornada pelo TikTok exige nova leitura.",
  TIKTOK_INVALID_RESPONSE: "O TikTok devolveu dados incompletos ou inválidos.",
  RECONCILIATION_FAILED:
    "O worker registrou uma falha e aguarda nova tentativa.",
  PACKAGE_REVIEW_REQUIRED:
    "Confira o vínculo e o estado do pacote no Seller Center.",
  PAYMENT_NOT_IN_STATEMENT_LIST:
    "Confira o pagamento pendente nos extratos do Seller Center.",
  CONNECTION_UNAVAILABLE:
    "A loja ainda está indisponível para processar o evento.",
  AUTHORIZATION_IN_PROGRESS: "Aguardando a conclusão da autorização da loja.",
  PROCESSING_INTERRUPTED: "O processamento deste evento foi interrompido.",
};

const notices: Record<string, string> = {
  queued:
    "Reconciliação solicitada. O worker processará a fila na próxima execução.",
  busy: "A reconciliação deste recurso já está em andamento.",
  disconnected: "Conecte a loja para solicitar a reconciliação.",
  migration_pending:
    "A estrutura de reconciliação ainda está pendente neste banco.",
  unavailable:
    "A solicitação está indisponível. Confira a conexão e a configuração desta operação.",
};

function issueText(code: string) {
  return Object.hasOwn(issues, code)
    ? issues[code]
    : "Confira o código no registro de sincronização.";
}

function date(value: string) {
  return dateTime.format(new Date(value));
}

export async function TikTokSynchronizationPanel({
  result,
}: {
  result?: string;
}) {
  const target = configuredAdminTikTokTarget();
  const overview = target
    ? await readTikTokAdminOverview(database, target).catch(() => null)
    : null;
  const enabled = isTikTokReconciliationEnabled();
  const notice =
    result && Object.hasOwn(notices, result) ? notices[result] : null;
  return (
    <section
      id="sincronizacao"
      className="grid gap-4"
      aria-labelledby="titulo-sincronizacao"
    >
      <div className="rounded-2xl border border-brand/12 bg-surface p-5 sm:p-6">
        <h2
          id="titulo-sincronizacao"
          className="font-display text-2xl text-brand"
        >
          Sincronização e reconciliação
        </h2>
        {notice && (
          <p role="status" className="mt-3 text-sm">
            {notice}
          </p>
        )}
        {!enabled && (
          <p className="mt-3 text-sm text-muted">
            A reconciliação periódica está desativada.
          </p>
        )}
        {overview?.state === "migration_pending" && (
          <p className="mt-3 text-sm text-muted">{notices.migration_pending}</p>
        )}
        {target && !overview && (
          <p className="mt-3 text-sm text-muted">
            Os registros estão indisponíveis no momento.
          </p>
        )}
        {(!target || overview?.state === "disconnected") && (
          <p className="mt-3 text-sm text-muted">
            Selecione a loja configurada e faça a conexão para acompanhar as
            operações.
          </p>
        )}
        {overview?.state === "ready" && (
          <ul className="mt-4 divide-y divide-border">
            {Object.entries(reconciliationLabels).map(([resource, label]) => {
              const state = overview.resources.find(
                (item) => item.resource === resource,
              );
              const completed =
                resource === "inventory"
                  ? overview.metrics.inventory_at
                  : state?.last_succeeded_at;
              const requested = Boolean(
                state?.reconcile_requested_at &&
                  (!completed ||
                    new Date(state.reconcile_requested_at).getTime() >
                      new Date(completed).getTime()),
              );
              const eligible =
                isRequestableReconciliation(resource) &&
                canRequestTikTokReconciliation(resource);
              return (
                <li
                  key={resource}
                  className="grid gap-2 py-3 sm:grid-cols-[1fr_auto] sm:items-center"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{label}</strong>
                      {state?.claimed_at ? (
                        <AdminStatusBadge status="draft" label="Em execução" />
                      ) : state?.last_error_code ? (
                        <AdminStatusBadge status="inactive" label="Atenção" />
                      ) : requested ? (
                        <AdminStatusBadge status="draft" label="Solicitada" />
                      ) : null}
                    </div>
                    {completed && (
                      <p className="mt-1 text-xs text-muted">
                        Última conferência {date(completed)}
                      </p>
                    )}
                    {!completed &&
                      !state?.claimed_at &&
                      !requested &&
                      !state?.last_error_code && (
                        <p className="mt-1 text-xs text-muted">
                          Sem conferência registrada.
                        </p>
                      )}
                    {state?.last_error_code && (
                      <>
                        <p className="mt-1 text-sm text-muted">
                          {issueText(state.last_error_code)}{" "}
                          <code className="break-all text-xs">
                            {state.last_error_code}
                          </code>
                        </p>
                        {eligible &&
                          overview.connection.status === "active" && (
                            <p className="mt-1 text-xs text-muted">
                              Nova tentativa a partir de{" "}
                              {date(state.next_attempt_at)}
                            </p>
                          )}
                      </>
                    )}
                  </div>
                  {eligible && overview.connection.status === "active" && (
                    <form action={requestTikTokReconciliation}>
                      <input type="hidden" name="resource" value={resource} />
                      <button
                        className="button-secondary text-sm"
                        type="submit"
                        disabled={Boolean(state?.claimed_at)}
                        aria-label={`Reconciliar ${label.toLowerCase()}`}
                      >
                        Reconciliar
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {overview?.state === "ready" && (
        <>
          <nav
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
            aria-label="Pendências da loja"
          >
            <Link href="/admin/tiktok-shop/catalogo?status=review">
              <AdminMetricCard
                label="Anúncios com divergência"
                value={overview.metrics.catalog}
              />
            </Link>
            <Link href="/admin/estoque?status=divergent">
              <AdminMetricCard
                label="SKUs com divergência"
                value={overview.metrics.inventory}
              />
            </Link>
            <Link href="/admin/pedidos?canal=tiktok_shop">
              <AdminMetricCard
                label="Pedidos com erro"
                value={overview.metrics.orders}
              />
            </Link>
            <Link href="#webhooks">
              <AdminMetricCard
                label="Webhooks com erro"
                value={overview.metrics.webhooks}
              />
            </Link>
            <Link href="/admin/financeiro?canal=tiktok_shop">
              <AdminMetricCard
                label="Extratos em revisão"
                value={overview.metrics.finance}
              />
            </Link>
          </nav>
          <section
            id="webhooks"
            className="rounded-2xl border border-brand/12 bg-surface p-5"
          >
            <h3 className="font-display text-xl text-brand">
              Erros recentes de webhooks
            </h3>
            {overview.webhooks.length ? (
              <ul className="mt-3 divide-y divide-border text-sm">
                {overview.webhooks.map((event) => (
                  <li key={event.id} className="py-2">
                    <strong>Evento {event.event_type}</strong> ·{" "}
                    {date(event.event_at)} ·{" "}
                    {event.status === "failed"
                      ? "Falhou"
                      : "Aguarda nova tentativa"}
                    {event.last_error_code && (
                      <p className="text-muted">
                        {issueText(event.last_error_code)}{" "}
                        <code className="break-all text-xs">
                          {event.last_error_code}
                        </code>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">
                Nenhum webhook com erro pendente.
              </p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
