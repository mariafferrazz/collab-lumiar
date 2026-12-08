import { randomUUID } from "node:crypto";

import type { Metadata } from "next";

import {
  createFinancialChargeRuleAction,
  createFinancialPolicyAction,
  reconcileFinancialSnapshotAction,
  recordFinancialPayoutAction,
} from "@/app/admin/actions";
import {
  AdminBreadcrumbs,
  AdminChannelFilter,
  AdminEmptyState,
  AdminMetricCard,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import {
  FinancialChargeRuleForm,
  FinancialPayoutForm,
  FinancialPolicyForm,
  FinancialReconciliationForm,
} from "@/components/admin/financial-forms";
import {
  CURRENT_PRICING_VERSION,
  usesNetMarginPricing,
} from "@/lib/financial/calculation";
import { parseOperationalFinancialFilters } from "@/lib/financial/operations-validation";
import { formatPrice } from "@/lib/format";
import { readSalesChannelFilter } from "@/lib/orders/channel-routing";
import { requireAdminSession } from "@/lib/server/auth-session";
import { financialService } from "@/lib/server/financial/service";
import { TikTokFinancePanel } from "./tiktok-panel";

export const metadata: Metadata = {
  title: "Financeiro — Administração",
};

const reconciliationLabels = {
  pending: "Pendente",
  reconciled: "Conciliada",
  review_required: "Revisão necessária",
  blocked: "Bloqueada",
  reversed: "Revertida",
} as const;

const beneficiaryLabels = {
  artist: "Artista",
  owner: "Proprietária",
  organizer: "Organizadora",
} as const;

function KnownAmount({ value }: { value: number | null }) {
  return value === null ? (
    <span className="font-bold text-warning">Não confirmado</span>
  ) : (
    <span>{formatPrice(value)}</span>
  );
}

function MoneyMetric({
  label,
  value,
  note,
}: {
  label: string;
  value: number;
  note?: string;
}) {
  return (
    <article className="rounded-2xl border border-brand/12 bg-surface p-5">
      <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted">
        {label}
      </p>
      <p className="mt-3 font-display text-3xl text-brand">
        {formatPrice(value)}
      </p>
      {note ? <p className="mt-2 text-xs text-muted">{note}</p> : null}
    </article>
  );
}

export default async function FinancialAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminSession();
  const parameters = await searchParams;
  const channel = readSalesChannelFilter(parameters.canal);
  const filters = parseOperationalFinancialFilters({
    from: parameters.from,
    to: parameters.to,
    status: parameters.status,
    orderId: parameters.orderId,
    movement: parameters.movement,
  });
  return (
    <div className="grid grid-cols-1 gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Financeiro" },
        ]}
      />
      <AdminPageHeader
        description="Acompanhe vendas, extratos, conciliação e repasses do site e do TikTok Shop."
        eyebrow="Módulo financeiro"
        title="Operação e repasses"
      />
      <AdminChannelFilter
        basePath="/admin/financeiro"
        channel={channel}
        filters={{ from: parameters.from, to: parameters.to }}
      />

      {channel !== "site" && (
        <TikTokFinancePanel
          parameters={parameters}
          from={filters.from}
          to={filters.to}
        />
      )}
      {channel !== "tiktok_shop" && (
        <SiteFinancePanel
          filters={filters}
          parameters={parameters}
          siteOnly={channel === "site"}
        />
      )}
    </div>
  );
}

async function SiteFinancePanel({
  filters,
  parameters,
  siteOnly,
}: {
  filters: ReturnType<typeof parseOperationalFinancialFilters>;
  parameters: Record<string, string | string[] | undefined>;
  siteOnly: boolean;
}) {
  const [dashboard, policies, rules, operations] = await Promise.all([
    financialService.dashboard(),
    financialService.policies(),
    financialService.rules(),
    financialService.operationalDashboard(filters),
  ]);
  const { metrics } = dashboard;
  return (
    <>
      <h2 className="font-display text-2xl text-brand">
        Financeiro Site COLLAB
      </h2>
      {!operations.available ? (
        <AdminEmptyState
          description="A migration 0006_collab_financial_operations ainda não foi aplicada neste banco. A precificação existente continua disponível e nenhuma venda é inferida."
          title="Estrutura operacional pendente"
        />
      ) : (
        <>
          <form
            action="/admin/financeiro"
            className="grid grid-cols-1 gap-3 rounded-2xl border border-brand/12 bg-surface p-4 sm:grid-cols-2 xl:grid-cols-6"
          >
            {siteOnly && <input type="hidden" name="canal" value="site" />}
            <label className="grid gap-1 text-xs font-bold text-muted">
              De
              <input
                className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-3 font-normal"
                name="from"
                type="date"
                defaultValue={
                  typeof parameters.from === "string"
                    ? parameters.from
                    : undefined
                }
              />
            </label>
            <label className="grid gap-1 text-xs font-bold text-muted">
              Até
              <input
                className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-3 font-normal"
                name="to"
                type="date"
                defaultValue={
                  typeof parameters.to === "string" ? parameters.to : undefined
                }
              />
            </label>
            <label className="grid gap-1 text-xs font-bold text-muted">
              Situação
              <select
                className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-3 font-normal"
                name="status"
                defaultValue={filters.status ?? ""}
              >
                <option value="">Todas</option>
                {Object.entries(reconciliationLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-bold text-muted">
              Pedido (UUID)
              <input
                className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-3 font-normal"
                name="orderId"
                type="search"
                defaultValue={filters.orderId ?? ""}
              />
            </label>
            <label className="grid gap-1 text-xs font-bold text-muted">
              Movimento
              <select
                className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-3 font-normal"
                name="movement"
                defaultValue={filters.movement ?? ""}
              >
                <option value="">Todos</option>
                <option value="payment_approved">Pagamento aprovado</option>
                <option value="funds_received">Valor recebido</option>
                <option value="funds_available">Valor disponível</option>
                <option value="payment_fee">Taxa</option>
                <option value="tax">Tributo</option>
                <option value="refund">Reembolso</option>
                <option value="chargeback">Contestação</option>
                <option value="payout">Repasse</option>
              </select>
            </label>
            <button className="button-secondary self-end" type="submit">
              Filtrar
            </button>
          </form>

          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <AdminMetricCard
              label="Pedidos pagos observados"
              value={operations.metrics.paidOrders}
            />
            <AdminMetricCard
              label="Conciliações pendentes"
              value={operations.metrics.pending}
            />
            <MoneyMetric
              label="Mercadorias"
              value={operations.metrics.merchandiseInCents}
            />
            <MoneyMetric
              label="Fretes separados"
              value={operations.metrics.shippingInCents}
            />
            <MoneyMetric
              label="Líquido confirmado"
              value={operations.metrics.netReceivedInCents}
            />
            <MoneyMetric
              label="Taxas efetivas conhecidas"
              note={`${operations.metrics.unknownFeeCount} venda(s) ainda sem taxa confirmada`}
              value={operations.metrics.actualPaymentFeeInCents}
            />
            <MoneyMetric
              label="Tributos efetivos conhecidos"
              note={`${operations.metrics.unknownTaxCount} venda(s) ainda sem tributo confirmado`}
              value={operations.metrics.actualTaxInCents}
            />
            <MoneyMetric
              label="Repasses registrados"
              value={operations.metrics.payoutsInCents}
            />
          </section>

          <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
            <h2 className="font-display text-3xl text-brand">
              Vendas e conciliação
            </h2>
            {operations.snapshots.length ? (
              <div className="mt-5 grid gap-4">
                {operations.snapshots.map((snapshot) => {
                  const usesNetMargin = usesNetMarginPricing(
                    snapshot.calculationVersion,
                  );
                  const usesCurrentPricing =
                    snapshot.calculationVersion === CURRENT_PRICING_VERSION;
                  const margin = snapshot.settledMarginInCents;
                  const partyShare = usesNetMargin
                    ? margin === null
                      ? null
                      : Math.floor(margin / 2)
                    : null;
                  return (
                    <article
                      className="rounded-2xl border border-brand/12 bg-background p-4"
                      key={snapshot.id}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wide text-muted">
                            Pedido {snapshot.orderId.slice(0, 8)}
                          </p>
                          <h3 className="mt-1 font-display text-2xl text-brand">
                            {formatPrice(snapshot.transactionAmountInCents)}
                          </h3>
                        </div>
                        <span className="rounded-full bg-brand/8 px-3 py-1 text-xs font-bold text-brand">
                          {reconciliationLabels[snapshot.reconciliationStatus]}
                        </span>
                      </div>
                      <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <dt className="text-muted">Mercadoria</dt>
                          <dd className="font-bold">
                            {formatPrice(snapshot.merchandiseAmountInCents)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Frete</dt>
                          <dd className="font-bold">
                            {formatPrice(snapshot.shippingAmountInCents)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Taxa efetiva</dt>
                          <dd>
                            <KnownAmount
                              value={snapshot.actualPaymentFeeInCents}
                            />
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Tributo efetivo</dt>
                          <dd>
                            <KnownAmount value={snapshot.actualTaxInCents} />
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">
                            {usesCurrentPricing
                              ? "Artistas · 60% da mercadoria"
                              : "Custo dos artistas"}
                          </dt>
                          <dd className="font-bold">
                            {formatPrice(snapshot.artistCostInCents)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">
                            {usesCurrentPricing
                              ? "Desenvolvedora"
                              : "Proprietária"}
                            {usesCurrentPricing && margin === null
                              ? " · antes dos encargos"
                              : ""}
                          </dt>
                          <dd className="font-bold">
                            {usesNetMargin ? (
                              <KnownAmount
                                value={
                                  partyShare ??
                                  (usesCurrentPricing
                                    ? snapshot.ownerShareInCents
                                    : null)
                                }
                              />
                            ) : (
                              formatPrice(snapshot.ownerShareInCents)
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">
                            Organizadora
                            {usesCurrentPricing && margin === null
                              ? " · antes dos encargos"
                              : ""}
                          </dt>
                          <dd className="font-bold">
                            {usesNetMargin ? (
                              <KnownAmount
                                value={
                                  partyShare ??
                                  (usesCurrentPricing
                                    ? snapshot.organizerShareInCents
                                    : null)
                                }
                              />
                            ) : (
                              formatPrice(snapshot.organizerShareInCents)
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">
                            Residual de arredondamento
                          </dt>
                          <dd className="font-bold">
                            {usesNetMargin ? (
                              <KnownAmount
                                value={margin === null ? null : margin % 2}
                              />
                            ) : (
                              formatPrice(snapshot.roundingResidualInCents)
                            )}
                          </dd>
                        </div>
                      </dl>
                      {usesNetMargin ? (
                        <p className="mt-4 text-sm text-muted">
                          Retenções confirmadas no provedor{" "}
                          <KnownAmount
                            value={snapshot.providerWithholdingInCents}
                          />
                          {" · "}Despesas apuradas{" "}
                          <KnownAmount
                            value={snapshot.operatingExpenseInCents}
                          />
                        </p>
                      ) : null}
                      {usesNetMargin && snapshot.providerChargesNeedReview ? (
                        <p className="mt-2 text-sm text-muted">
                          Confira a cobrança no extrato do Mercado Pago.
                        </p>
                      ) : null}
                      {(!usesNetMargin || margin === null) &&
                      new Set(["pending", "review_required"]).has(
                        snapshot.reconciliationStatus,
                      ) ? (
                        <details className="mt-5 rounded-xl border border-brand/10 p-4">
                          <summary className="cursor-pointer text-sm font-bold text-brand">
                            Conciliar valores confirmados
                          </summary>
                          <div className="mt-4">
                            <FinancialReconciliationForm
                              action={reconcileFinancialSnapshotAction}
                              idempotencyKey={randomUUID()}
                              snapshotId={snapshot.id}
                              provider={
                                usesNetMargin
                                  ? {
                                      fee: snapshot.actualPaymentFeeInCents,
                                      withholding:
                                        snapshot.providerWithholdingInCents,
                                      net: snapshot.netReceivedInCents,
                                    }
                                  : undefined
                              }
                            />
                          </div>
                        </details>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <AdminEmptyState
                description="Nenhum evento financeiro legítimo corresponde aos filtros. Simulações não são exibidas como vendas."
                title="Nenhuma venda operacional"
              />
            )}
          </section>

          <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
            <h2 className="font-display text-3xl text-brand">
              Obrigações e repasses
            </h2>
            <p className="mt-2 text-sm text-muted">
              A elegibilidade depende de conciliação. Registrar um repasse não
              movimenta dinheiro.
            </p>
            {operations.payables.length ? (
              <div className="mt-5 grid gap-4 lg:grid-cols-2">
                {operations.payables.map((payable) => {
                  const paid = operations.payouts
                    .filter(({ payableId }) => payableId === payable.id)
                    .reduce((total, payout) => total + payout.amountInCents, 0);
                  const remaining = payable.amountInCents - paid;
                  return (
                    <article
                      className="rounded-2xl border border-brand/12 bg-background p-4"
                      key={payable.id}
                    >
                      <div className="flex justify-between gap-3">
                        <div>
                          <p className="text-xs text-muted">
                            {beneficiaryLabels[payable.beneficiaryKind]}
                          </p>
                          <h3 className="font-display text-2xl text-brand">
                            {formatPrice(payable.amountInCents)}
                          </h3>
                        </div>
                        <span className="text-xs font-bold text-brand">
                          {payable.status}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-muted">
                        Pago: {formatPrice(paid)} · Saldo:{" "}
                        {formatPrice(remaining)}
                      </p>
                      {new Set(["eligible", "partially_paid"]).has(
                        payable.status,
                      ) && remaining > 0 ? (
                        <details className="mt-4 rounded-xl border border-brand/10 p-3">
                          <summary className="cursor-pointer text-sm font-bold text-brand">
                            Registrar pagamento manual
                          </summary>
                          <div className="mt-4">
                            <FinancialPayoutForm
                              action={recordFinancialPayoutAction}
                              idempotencyKey={randomUUID()}
                              maximumInCents={remaining}
                              payableId={payable.id}
                            />
                          </div>
                        </details>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <AdminEmptyState
                description="Ainda não existem obrigações geradas por pagamentos verificados."
                title="Nenhum repasse previsto"
              />
            )}
          </section>
        </>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AdminMetricCard label="Custos cadastrados" value={metrics.costs} />
        <AdminMetricCard
          label="Cenários calculados"
          value={metrics.scenarios}
        />
        <AdminMetricCard
          label="Preços validados"
          value={metrics.validatedScenarios}
        />
        <AdminMetricCard
          label="Parâmetros aprovados"
          note={`${metrics.approvedPolicies} política(s) e ${metrics.approvedRules} regra(s)`}
          value={metrics.approvedPolicies + metrics.approvedRules}
        />
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
          <h2 className="font-display text-3xl text-brand">
            Política comercial
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted">
            A mercadoria recebe acréscimo de 60% sobre a base. A regra do site
            protege a parcela do artista e divide os encargos entre as gestoras.
          </p>
          <div className="mt-6">
            <FinancialPolicyForm action={createFinancialPolicyAction} />
          </div>
        </section>
        <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
          <h2 className="font-display text-3xl text-brand">
            Políticas registradas
          </h2>
          {policies.length ? (
            <ul className="mt-5 divide-y divide-brand/10">
              {policies.map((policy) => (
                <li className="py-4 text-sm" key={policy.id}>
                  <strong>
                    {policy.code} · versão {policy.version}
                  </strong>
                  <p className="mt-1 text-xs text-muted">
                    {policy.status === "approved"
                      ? "Aprovada e imutável"
                      : "Rascunho"}{" "}
                    · vigência desde{" "}
                    {policy.effectiveFrom.toLocaleDateString("pt-BR")}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <AdminEmptyState
              description="Registre a decisão comercial antes de validar preços."
              title="Nenhuma política"
            />
          )}
        </section>
      </div>

      <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
        <h2 className="font-display text-3xl text-brand">
          Taxas e tributos de formação de preço
        </h2>
        <p className="mt-3 text-sm leading-6 text-muted">
          Estimativas aprovadas formam o preço, mas não substituem os valores
          efetivos conciliados acima.
        </p>
        <div className="mt-6">
          <FinancialChargeRuleForm action={createFinancialChargeRuleAction} />
        </div>
        {rules.length ? (
          <div className="mt-8 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-brand/10 text-xs uppercase text-muted">
                <tr>
                  <th className="py-3 pr-4">Regra</th>
                  <th className="py-3 pr-4">Incidência</th>
                  <th className="py-3 pr-4">Valores</th>
                  <th className="py-3">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand/10">
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td className="py-3 pr-4">
                      <strong>{rule.name}</strong>
                      <span className="block text-xs text-muted">
                        {rule.kind === "tax" ? "Tributo" : rule.paymentMethod}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      {rule.incidenceBase} · {rule.applicationScope}
                    </td>
                    <td className="py-3 pr-4">
                      {(rule.percentageBasisPoints / 100).toFixed(2)}% +{" "}
                      {formatPrice(rule.fixedAmountInCents)}
                    </td>
                    <td className="py-3">
                      {rule.status === "approved" ? "Aprovada" : "Rascunho"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </>
  );
}
