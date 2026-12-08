import { database } from "@/lib/server/database";
import { readTikTokAfterSales } from "@/lib/server/tiktok-shop/after-sales";
import { stockInspectionAllowed } from "@/lib/server/tiktok-shop/after-sales-api";
import {
  isTikTokAfterSalesEnabled,
  isTikTokShopAuthorizationEnabled,
} from "@/lib/server/tiktok-shop/authorization-settings";
import { submitTikTokAfterSales } from "./after-sales-actions";

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const statusLabels: Record<string, string> = {
  CANCELLATION_REQUEST_PENDING: "Cancelamento solicitado",
  CANCELLATION_REQUEST_SUCCESS: "Cancelamento aprovado",
  CANCELLATION_REQUEST_CANCEL: "Solicitação de cancelamento encerrada",
  CANCELLATION_REQUEST_CANCELLED: "Solicitação de cancelamento encerrada",
  CANCELLATION_REQUEST_COMPLETE: "Cancelamento concluído",
  RETURN_OR_REFUND_REQUEST_PENDING: "Em análise",
  AWAITING_BUYER_SHIP: "Aguardando envio pelo comprador",
  BUYER_SHIPPED_ITEM: "Enviado pelo comprador",
  RETURN_OR_REFUND_REQUEST_SUCCESS: "Reembolso aprovado",
  RETURN_OR_REFUND_REQUEST_COMPLETE: "Reembolso concluído",
  RETURN_OR_REFUND_REQUEST_CANCEL: "Solicitação encerrada",
  REFUND_OR_RETURN_REQUEST_REJECT: "Solicitação rejeitada",
  REJECT_RECEIVE_PACKAGE: "Devolução rejeitada após análise",
};
const decisions: Record<string, string> = {
  released: "Reserva liberada",
  restocked: "Reposto na alocação TikTok",
  unfit: "Sem reposição",
};

export async function TikTokAfterSalesPanel({
  orderId,
  total,
  notice,
}: {
  orderId: string;
  total: number | null;
  notice?: string;
}) {
  const result = await readTikTokAfterSales(database, orderId);
  if (!result) return null;
  const enabled =
    isTikTokShopAuthorizationEnabled() && isTikTokAfterSalesEnabled();
  return (
    <section
      id="pos-venda"
      className="grid gap-4 rounded-2xl border border-brand/15 bg-surface p-6"
    >
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="font-display text-3xl text-brand">
          Pós-venda TikTok Shop
        </h2>
        {enabled && (
          <form action={submitTikTokAfterSales}>
            <input type="hidden" name="orderId" value={orderId} />
            <input type="hidden" name="intent" value="refresh" />
            <button className="button-secondary" type="submit">
              Consultar TikTok
            </button>
          </form>
        )}
      </div>
      {notice && (
        <p className="text-sm text-muted" role="status">
          {notice.slice(0, 240)}
        </p>
      )}
      {result.cases.length ? (
        <>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt>Reembolsado ao comprador</dt>
              <dd className="font-bold">
                {money.format(result.refunded / 100)}
              </dd>
            </div>
            {total !== null && (
              <div>
                <dt>Total do comprador após reembolsos</dt>
                <dd className="font-bold">
                  {money.format((total - result.refunded) / 100)}
                </dd>
              </div>
            )}
          </dl>
          <ul className="divide-y divide-border">
            {result.cases.map((item) => (
              <li key={item.id} className="grid gap-3 py-4">
                <div>
                  <strong>
                    {item.kind === "cancellation"
                      ? "Cancelamento"
                      : item.external_type === "REFUND"
                        ? "Reembolso sem devolução"
                        : "Devolução"}{" "}
                    {item.external_case_id}
                  </strong>
                  <p className="text-sm text-muted">
                    {statusLabels[item.external_status] ?? item.external_status}
                    {item.posted
                      ? ` · ${money.format(Number(item.posted) / 100)}`
                      : ""}
                  </p>
                  {item.refund_issue && (
                    <p className="text-sm text-muted">
                      Reembolso ou itens aguardando conciliação.
                    </p>
                  )}
                </div>
                {result.items
                  .filter((line) => line.case_id === item.id)
                  .map((line) => (
                    <div
                      key={line.item_id}
                      className="grid gap-2 rounded-lg border border-brand/10 p-3 text-sm"
                    >
                      <p>
                        {line.product_name} · {line.sku}
                        {line.refund !== null
                          ? ` · ${money.format(Number(line.refund) / 100)}`
                          : ""}
                      </p>
                      {line.decision ? (
                        <p>
                          {decisions[line.decision]}
                          {line.evidence ? ` · ${line.evidence}` : ""}
                        </p>
                      ) : enabled &&
                        !item.next_return_id &&
                        item.refund_issue !== "AFTER_SALE_ITEMS_CHANGED" &&
                        (line.stock === "active" ||
                          line.stock === "consumed") &&
                        stockInspectionAllowed(
                          item.kind,
                          item.external_type,
                          item.external_status,
                        ) ? (
                        <form
                          action={submitTikTokAfterSales}
                          className="flex flex-wrap items-end gap-2"
                        >
                          <input type="hidden" name="orderId" value={orderId} />
                          <input
                            type="hidden"
                            name="afterSaleId"
                            value={item.id}
                          />
                          <input
                            type="hidden"
                            name="itemId"
                            value={line.item_id}
                          />
                          <label className="grid gap-1">
                            Condição após vistoria
                            <select
                              name="condition"
                              className="rounded border p-2"
                              required
                              defaultValue=""
                            >
                              <option value="" disabled>
                                Selecione a condição
                              </option>
                              {item.external_status !==
                                "REJECT_RECEIVE_PACKAGE" && (
                                <option value="sellable">
                                  Disponível e em condição de venda
                                </option>
                              )}
                              <option value="unfit">
                                Ausente ou sem condição de venda
                              </option>
                            </select>
                          </label>
                          <label className="grid gap-1">
                            Referência da conferência
                            <input
                              className="rounded border p-2"
                              name="evidence"
                              minLength={5}
                              maxLength={200}
                              required
                            />
                          </label>
                          <button className="button-secondary" type="submit">
                            Registrar vistoria
                          </button>
                        </form>
                      ) : null}
                    </div>
                  ))}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted">
          Nenhum caso de pós-venda registrado.
        </p>
      )}
    </section>
  );
}
