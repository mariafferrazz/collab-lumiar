import Link from "next/link";
import type { ComponentProps } from "react";
import { formatPrice } from "@/lib/format";
import { isOrderId } from "@/lib/orders/validation";
import { financialService } from "@/lib/server/financial/service";
import { isTikTokFinancialId } from "@/lib/server/tiktok-shop/finance-api";
import {
  reconcileTikTokOrderAction,
  syncTikTokStatementsAction,
} from "./tiktok-actions";

type Dashboard = Extract<
  Awaited<ReturnType<typeof financialService.tiktokDashboard>>,
  { status: "ready" }
>;
type Entry = Dashboard["entries"][number];
type Order = NonNullable<Dashboard["order"]>;

const inputClass =
  "min-h-10 rounded-xl border border-border bg-background px-3";
const paymentLabels = {
  PAID: "Transferido à conta bancária",
  SETTLED: "Liquidado no TikTok",
  PROCESSING: "Transferência em processamento",
  FAILED: "Falha na transferência",
};
const messages: Record<string, string> = {
  INVALID_STATEMENT_INTERVAL: "Informe um intervalo válido de até sete dias.",
  FINANCE_UNAVAILABLE:
    "A operação financeira está indisponível. Confira a conexão e a permissão de acesso a extratos.",
  TIKTOK_FINANCE_DISABLED: "A consulta de extratos está desativada.",
  TIKTOK_FINANCE_SCHEMA_MISSING:
    "A estrutura de extratos está pendente neste banco.",
  MANUAL_EVIDENCE_REQUIRED:
    "Informe os encargos fora do extrato e a referência fiscal.",
  FISCAL_APPROVAL_REQUIRED:
    "Registre a aprovação da configuração em Admin → Fiscal para apurar as parcelas.",
  FINANCIAL_EVIDENCE_CHANGED:
    "A base da apuração mudou. Confira o pedido e os lançamentos atualizados.",
  STATEMENT_REVIEW_REQUIRED:
    "Há divergência em um dos extratos vinculados. Confira os valores no Seller Center.",
  STATEMENT_TOTALS_DIVERGE:
    "Os valores detalhados divergem dos totais do extrato.",
  STATEMENT_CONTENT_CHANGED:
    "O extrato mudou após a importação e aguarda revisão.",
  STATEMENT_UNPAID:
    "O pedido ainda tem extrato com transferência pendente ou com falha.",
  ORDER_WITHOUT_STATEMENT:
    "O pedido aguarda um lançamento de venda no extrato.",
  REFUND_NOT_RECONCILED:
    "O reembolso registrado aguarda confirmação no extrato.",
  ORDER_RESERVE_OPEN: "O pedido tem valor em reserva no marketplace.",
  STATEMENT_RESERVE_UNALLOCATED:
    "O extrato tem uma reserva sem vínculo com pedido. Confira o valor efetivamente liquidado antes de apurar.",
  INSUFFICIENT_MARGIN:
    "O valor liquidado é insuficiente para cobrir a parcela protegida do artista e os encargos. O pedido precisa de revisão.",
  REVIEW_SAVED: "Apuração registrada para conferência dos repasses manuais.",
};

const displayDay = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" });
const string = (value: unknown) =>
  typeof value === "string" ? value : undefined;

function amountRows(amounts: [string, number | null | undefined][]) {
  return (
    <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {amounts
        .filter(([, value]) => value != null)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold">{formatPrice(value ?? 0)}</dd>
          </div>
        ))}
    </dl>
  );
}

function FinanceInput({
  label,
  ...input
}: ComponentProps<"input"> & { label: string }) {
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <input {...input} className={inputClass} />
    </label>
  );
}

function financeLink(
  fields: Record<string, string | undefined>,
  anchor = "tiktok-financeiro",
) {
  const query = new URLSearchParams({ canal: "tiktok_shop" });
  for (const [key, value] of Object.entries(fields))
    if (value) query.set(key, value);
  return `/admin/financeiro?${query}#${anchor}`;
}

function EntryDetail({
  entry,
  statementId,
}: {
  entry: Entry;
  statementId: string;
}) {
  const { amounts } = entry;
  const revenue = amounts.revenueBreakdown;
  const shipping = amounts.shippingBreakdown;
  const fees = amounts.feeBreakdown;
  const other = amounts.supplementary;
  return (
    <details className="border-t border-border py-2">
      <summary className="cursor-pointer text-sm">
        {entry.kind === "order"
          ? "Venda"
          : entry.kind === "reserve"
            ? "Reserva"
            : "Ajuste"}
        {" · "}
        {entry.external_order_id || entry.external_reference || entry.id}
        {" · "}
        {formatPrice(
          entry.kind === "reserve" ? amounts.reserve : amounts.settlement,
        )}
      </summary>
      <div className="grid gap-3 py-3">
        {entry.kind === "adjustment" && (
          <p className="text-sm">{entry.reported_type}</p>
        )}
        {amountRows([
          ["Venda bruta", revenue.subtotal_before_discount_amount],
          ["Desconto do vendedor", revenue.seller_discount_amount],
          ["Desconto da plataforma", other.platform_discount_amount],
          [
            "Desconto do vendedor devolvido",
            revenue.seller_discount_refund_amount,
          ],
          ["Reembolso ao comprador", other.customer_refund_amount],
          [
            "Mercadoria reembolsada",
            revenue.refund_subtotal_before_discount_amount,
          ],
          [
            "Receita do vendedor",
            entry.kind === "order" ? amounts.revenue : null,
          ],
          ["Frete líquido", entry.kind === "order" ? amounts.shipping : null],
          ["Frete efetivo", shipping.actual_shipping_fee_amount],
          [
            "Frete cobrado do comprador, líquido",
            shipping.customer_paid_shipping_fee_amount,
          ],
          [
            "Taxas e tributos",
            entry.kind === "order" ? amounts.feesAndTax : null,
          ],
          ["Comissão da plataforma", fees.platform_commission_amount],
          ["Taxa de transação", fees.transaction_fee_amount],
          ["Comissão de afiliados", fees.affiliate_commission_amount],
          [
            "Comissão de parceiros afiliados",
            fees.affiliate_partner_commission_amount,
          ],
          [
            "Comissão de anúncios afiliados",
            fees.affiliate_ads_commission_amount,
          ],
          [
            "Ajuste reportado",
            entry.kind === "adjustment" ? amounts.adjustment : null,
          ],
        ])}
        {entry.order_id ? (
          <Link
            className="underline"
            prefetch={false}
            href={financeLink(
              {
                extratoTikTok: statementId,
                pedidoTikTok: entry.order_id,
              },
              "tiktok-conciliacao",
            )}
          >
            Conferir pedido e parcelas
          </Link>
        ) : (
          entry.external_order_id && (
            <p className="text-sm text-muted">
              Pedido ainda sem vínculo com a COLLAB.
            </p>
          )
        )}
      </div>
    </details>
  );
}

function OrderReconciliation({
  order,
  orderId,
  statementId,
  enabled,
}: {
  order: Order;
  orderId: string;
  statementId?: string;
  enabled: boolean;
}) {
  const share = order.review?.evidence.share;
  return (
    <section
      id="tiktok-conciliacao"
      className="grid gap-3 border-t border-border pt-4"
    >
      <h3 className="font-semibold">
        Conciliação do pedido {order.externalOrderId}
      </h3>
      {amountRows([
        [
          "Valor liquidado no extrato",
          order.statementIds.length ? order.settlementInCents : null,
        ],
        ["Preço final da mercadoria", order.merchandiseInCents],
        ["Artistas · 60% da mercadoria", order.artistShareInCents],
        ["Reembolso no pós-venda", order.confirmedRefundInCents || null],
        [
          "Reembolso ao comprador no extrato",
          order.marketplaceRefundInCents || null,
        ],
      ])}
      {order.issue && (
        <p className="text-sm text-warning">{messages[order.issue]}</p>
      )}
      {order.hasOutdatedReview && (
        <p className="text-sm text-warning">
          A apuração anterior está no histórico. Revise com a regra atual e os
          lançamentos mais recentes.
        </p>
      )}
      {share &&
        amountRows([
          ["Margem líquida das gestoras", share.marginInCents],
          ["Desenvolvedora · 20% menos encargos", share.developerShareInCents],
          ["Organizadora · 20% menos encargos", share.organizerShareInCents],
          [
            "Excedente da liquidação fora do rateio",
            share.settlementSurplusInCents,
          ],
          ["Resíduo de arredondamento", share.residualInCents],
        ])}
      {enabled && !share && !order.issue && (
        <form action={reconcileTikTokOrderAction} className="grid gap-3">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="statementId" value={statementId} />
          <input type="hidden" name="evidenceHash" value={order.evidenceHash} />
          <div className="grid gap-3 sm:grid-cols-3">
            <FinanceInput
              label="Tributos fora do extrato (R$)"
              name="additionalTax"
              inputMode="decimal"
              required
            />
            <FinanceInput
              label="Outros encargos fora do extrato (R$)"
              name="outsideExpenses"
              inputMode="decimal"
              required
            />
            <FinanceInput
              label="Referência da apuração fiscal"
              name="fiscalReference"
              minLength={5}
              maxLength={180}
              required
            />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" name="confirmed" required />
            Confirmo que cada encargo foi informado uma única vez e ficou fora
            do extrato.
          </label>
          <button className="button-secondary justify-self-start" type="submit">
            Registrar apuração
          </button>
        </form>
      )}
    </section>
  );
}

export async function TikTokFinancePanel({
  parameters,
  from,
  to,
}: {
  parameters: Record<string, unknown>;
  from: Date | null;
  to: Date | null;
}) {
  const rawStatement = parameters.extratoTikTok;
  const rawCursor = parameters.depois;
  const rawOrder = string(parameters.pedidoTikTok);
  const statementId = isTikTokFinancialId(rawStatement)
    ? rawStatement
    : undefined;
  const cursor = isTikTokFinancialId(rawCursor) ? rawCursor : undefined;
  const orderId = rawOrder && isOrderId(rawOrder) ? rawOrder : undefined;
  const dashboard = await financialService
    .tiktokDashboard({ statementId, cursor, orderId, from, to })
    .catch(() => null);
  const notice = string(parameters.tiktokNotice);
  const sync = string(parameters.tiktokSync)?.match(
    /^(\d{1,3}),(\d{1,3}),(\d{1,3}),(\d{1,3})$/,
  );
  const filters = { from: string(parameters.from), to: string(parameters.to) };
  const statement =
    dashboard?.status === "ready" &&
    dashboard.statements.find(({ id }) => id === statementId);
  return (
    <section
      id="tiktok-financeiro"
      className="grid gap-4 rounded-2xl border border-brand/12 bg-surface p-6"
    >
      <h2 className="font-display text-2xl text-brand">
        Financeiro TikTok Shop
      </h2>
      {notice && (
        <p role="status" className="text-sm">
          {Object.hasOwn(messages, notice)
            ? messages[notice]
            : messages.FINANCE_UNAVAILABLE}
        </p>
      )}
      {sync && (
        <p role="status" className="text-sm">
          {sync[1]} novos · {sync[2]} já registrados · {sync[3]} em revisão ·{" "}
          {sync[4]} falhas
        </p>
      )}
      {!dashboard && <p className="text-sm">{messages.FINANCE_UNAVAILABLE}</p>}
      {dashboard?.status === "migration_pending" && (
        <p className="text-sm">{messages.TIKTOK_FINANCE_SCHEMA_MISSING}</p>
      )}
      {dashboard?.status === "shop_unavailable" && (
        <p className="text-sm">
          Conecte a loja TikTok Shop no painel administrativo para consultar
          seus extratos.
        </p>
      )}
      {dashboard?.status === "ready" && (
        <>
          <form
            action="/admin/financeiro"
            method="get"
            className="flex flex-wrap items-end gap-3"
          >
            <input type="hidden" name="canal" value="tiktok_shop" />
            <FinanceInput
              label="Extratos a partir de (UTC)"
              name="from"
              type="date"
              defaultValue={filters.from}
            />
            <FinanceInput
              label="Extratos até (UTC)"
              name="to"
              type="date"
              defaultValue={filters.to}
            />
            <button className="button-secondary" type="submit">
              Filtrar extratos
            </button>
          </form>
          {dashboard.enabled ? (
            <form
              action={syncTikTokStatementsAction}
              className="flex flex-wrap items-end gap-3"
            >
              <FinanceInput
                label="Extratos de (UTC)"
                name="start"
                type="date"
                required
              />
              <FinanceInput label="Até (UTC)" name="end" type="date" required />
              <button className="button-secondary" type="submit">
                Importar extratos
              </button>
            </form>
          ) : (
            <p className="text-sm text-muted">
              {messages.TIKTOK_FINANCE_DISABLED}
            </p>
          )}
          {!dashboard.statements.length && (
            <p className="text-sm text-muted">
              Nenhum extrato importado no período.
            </p>
          )}
          <ul className="divide-y divide-border">
            {dashboard.statements.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap justify-between gap-2 py-2 text-sm"
              >
                <Link
                  className="underline"
                  prefetch={false}
                  href={financeLink({ ...filters, extratoTikTok: item.id })}
                >
                  Extrato {item.id} ·{" "}
                  {displayDay.format(new Date(item.statement_at))}
                </Link>
                <span>
                  {formatPrice(item.amounts.payable)} ·{" "}
                  {item.issue
                    ? "Revisão necessária"
                    : paymentLabels[
                        item.payment_status as keyof typeof paymentLabels
                      ]}
                </span>
              </li>
            ))}
          </ul>
          {statement && (
            <>
              <h3 className="font-semibold">Extrato {statement.id}</h3>
              {statement.issue && (
                <p className="text-sm text-warning">
                  {messages[statement.issue]}
                </p>
              )}
              {amountRows([
                ["Receita no extrato", statement.amounts.revenue],
                ["Frete", statement.amounts.shipping],
                ["Taxas e tributos", statement.amounts.feesAndTax],
                ["Ajustes", statement.amounts.adjustment],
                ["Reservas", statement.amounts.reserve],
                ["Total liquidado", statement.amounts.settlement],
                ["Valor a transferir após reservas", statement.amounts.payable],
                [
                  "Transferido segundo o TikTok",
                  statement.payment_status === "PAID"
                    ? statement.amounts.payable
                    : null,
                ],
              ])}
              {statement.external_payment_id && (
                <p className="text-sm text-muted">
                  Pagamento {statement.external_payment_id}
                  {statement.paid_at &&
                    ` · ${displayDay.format(new Date(statement.paid_at))}`}
                </p>
              )}
              <div>
                {dashboard.entries.slice(0, 100).map((entry) => (
                  <EntryDetail
                    key={entry.id}
                    entry={entry}
                    statementId={statement.id}
                  />
                ))}
              </div>
              {dashboard.entries.length > 100 && (
                <Link
                  className="underline"
                  prefetch={false}
                  href={financeLink({
                    ...filters,
                    extratoTikTok: statement.id,
                    depois: dashboard.entries[99]?.id,
                  })}
                >
                  Próximos lançamentos
                </Link>
              )}
            </>
          )}
          {dashboard.order && orderId && (
            <OrderReconciliation
              enabled={dashboard.enabled}
              order={dashboard.order}
              orderId={orderId}
              statementId={statementId}
            />
          )}
        </>
      )}
    </section>
  );
}
