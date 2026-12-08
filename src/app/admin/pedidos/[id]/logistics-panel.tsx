import Link from "next/link";
import { database } from "@/lib/server/database";
import { getTikTokShopAccess } from "@/lib/server/tiktok-shop/access";
import {
  readTikTokDispatchOptions,
  readTikTokDispatchStates,
} from "@/lib/server/tiktok-shop/dispatch";
import {
  configuredMelhorEnvioTikTokApproval,
  configuredTikTokLogisticsConfirmation,
  isMarketplacePackageId,
  readTikTokFulfillment,
  readTikTokTracking,
} from "@/lib/server/tiktok-shop/fulfillment";
import { submitTikTokLogistics } from "./logistics-actions";

const packageStatuses: Record<string, string> = {
  TO_FULFILL: "Aguardando despacho",
  PROCESSING: "Aguardando coleta ou postagem",
  FULFILLING: "Em trânsito",
  COMPLETED: "Entregue",
  CANCELLED: "Cancelado",
};

const packageDetails: Record<string, string> = {
  RTSING: "Emissão da etiqueta em andamento",
  RTS: "Pronto para envio",
  ISSUE: "Falha na preparação do pacote",
  SHIP_EXCEPTION: "Ocorrência no transporte",
  PART_DELIVERED_AND_EXCEPTION: "Entrega parcial com ocorrência",
};

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

function PackageAction({
  orderId,
  packageId,
  intent,
  children,
}: {
  orderId: string;
  packageId: string;
  intent: "label" | "quote" | "reconcile";
  children: string;
}) {
  return (
    <form action={submitTikTokLogistics}>
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="packageId" value={packageId} />
      <button
        className="button-secondary"
        type="submit"
        name="intent"
        value={intent}
      >
        {children}
      </button>
    </form>
  );
}

function DispatchForm({
  orderId,
  packageId,
  options,
}: {
  orderId: string;
  packageId: string;
  options: Awaited<ReturnType<typeof readTikTokDispatchOptions>> | null;
}) {
  if (
    !options ||
    (options.mode === "seller"
      ? !options.carriers.length
      : !options.dropOff && !options.slots.length)
  ) {
    return (
      <p className="text-muted">
        Nenhuma opção de despacho disponível para o pacote. Confira na Central
        do Vendedor.
      </p>
    );
  }
  return (
    <form action={submitTikTokLogistics} className="grid max-w-md gap-3">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="packageId" value={packageId} />
      {options.mode === "seller" ? (
        <>
          <label className="grid gap-1">
            Transportadora
            <select
              className="rounded border border-border bg-surface p-2"
              name="carrierId"
              required
              defaultValue=""
            >
              <option value="" disabled>
                Selecione
              </option>
              {options.carriers.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name || id}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Código de rastreio fornecido pela transportadora
            <input
              className="rounded border border-border p-2"
              name="tracking"
              required
              minLength={4}
              maxLength={50}
            />
          </label>
        </>
      ) : (
        <label className="grid gap-1">
          Entrega à transportadora
          <select
            className="rounded border border-border bg-surface p-2"
            name="handover"
            required
            defaultValue=""
          >
            <option value="" disabled>
              Selecione
            </option>
            {options.dropOff && (
              <option value="DROP_OFF">Postagem no ponto de entrega</option>
            )}
            {options.slots.map(({ start_time, end_time }) => {
              const slot = `${start_time}:${end_time}`;
              return (
                <option key={slot} value={slot}>
                  Coleta{" "}
                  {dateTime.formatRange(start_time * 1000, end_time * 1000)}
                </option>
              );
            })}
          </select>
        </label>
      )}
      <button
        className="button-secondary justify-self-start"
        type="submit"
        name="intent"
        value="dispatch"
      >
        Confirmar despacho
      </button>
    </form>
  );
}

export async function TikTokLogisticsPanel({
  orderId,
  notice,
  selectedPackage,
  showTracking,
}: {
  orderId: string;
  notice?: string;
  selectedPackage: unknown;
  showTracking: boolean;
}) {
  const confirmation = configuredTikTokLogisticsConfirmation();
  const order = confirmation
    ? await readTikTokFulfillment(
        database,
        getTikTokShopAccess,
        orderId,
        confirmation,
      ).catch(() => null)
    : null;
  const states = order
    ? await readTikTokDispatchStates(database, order.link).catch(() => null)
    : null;
  const selected = order?.packages.find(
    (pack) =>
      pack.id === selectedPackage &&
      pack.dispatchable &&
      states &&
      !states.has(pack.id),
  );
  const [options, timeline] = await Promise.all([
    selected && isMarketplacePackageId(selectedPackage)
      ? readTikTokDispatchOptions(
          database,
          getTikTokShopAccess,
          orderId,
          selectedPackage,
          confirmation,
        ).catch(() => null)
      : null,
    order && showTracking
      ? readTikTokTracking(
          database,
          getTikTokShopAccess,
          orderId,
          confirmation,
        ).catch(() => null)
      : null,
  ]);
  const approvedQuote =
    order?.mode === "seller" && configuredMelhorEnvioTikTokApproval();
  const path = `/admin/pedidos/${orderId}`;
  return (
    <section
      id="logistica"
      className="grid gap-3 rounded-2xl border border-brand/15 bg-surface p-6"
    >
      <h2 className="font-display text-3xl text-brand">
        Logística TikTok Shop
      </h2>
      {!confirmation && (
        <p className="text-sm text-muted">
          Operações bloqueadas até a configuração e a confirmação da modalidade
          da loja na Central do Vendedor.
        </p>
      )}
      {confirmation && !order && (
        <p className="text-sm text-muted">
          Não foi possível confirmar os dados logísticos deste pedido no TikTok
          Shop.
        </p>
      )}
      {order && (
        <p className="text-sm text-muted">
          {order.mode === "platform"
            ? "Envio pela plataforma"
            : "Envio pelo vendedor"}
        </p>
      )}
      {notice && (
        <p className="text-sm text-muted" role="status">
          {notice.slice(0, 240)}
        </p>
      )}
      {order && (
        <>
          {order.packages.some((pack) => pack.status === "TO_FULFILL") &&
            !order.invoiceReady && (
              <p className="text-sm text-muted">
                Confira o envio e a validação da nota fiscal na Central do
                Vendedor antes de despachar.
              </p>
            )}
          {!states && (
            <p className="text-sm text-muted">
              O registro de despacho está indisponível.
            </p>
          )}
          {order.unavailablePackages > 0 && (
            <p className="text-sm text-muted">
              Alguns pacotes precisam ser consultados na Central do Vendedor.
            </p>
          )}
          {order.packages.length > 0 && (
            <ul className="divide-y divide-border">
              {order.packages.map((pack) => {
                const state = states?.get(pack.id);
                return (
                  <li key={pack.id} className="grid gap-2 py-3 text-sm">
                    <strong>Pacote {pack.id}</strong>
                    <p className="text-muted">
                      {[
                        packageStatuses[pack.status] || "Status indisponível",
                        packageDetails[pack.subStatus],
                        pack.carrier,
                        pack.tracking && `Rastreio ${pack.tracking}`,
                        pack.handover === "DROP_OFF" &&
                          "Postagem em ponto de entrega",
                        pack.handover === "PICKUP" &&
                          (pack.pickupSlot
                            ? `Coleta ${dateTime.formatRange(pack.pickupSlot.start_time * 1000, pack.pickupSlot.end_time * 1000)}`
                            : "Coleta"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {state && (
                      <p className="text-muted">
                        {state === "accepted"
                          ? "Despacho aceito pelo TikTok"
                          : "Despacho aguardando confirmação"}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {pack.labelReady && (
                        <PackageAction
                          orderId={orderId}
                          packageId={pack.id}
                          intent="label"
                        >
                          Abrir etiqueta oficial
                        </PackageAction>
                      )}
                      {approvedQuote && pack.quotable && (
                        <PackageAction
                          orderId={orderId}
                          packageId={pack.id}
                          intent="quote"
                        >
                          Cotar serviço aprovado
                        </PackageAction>
                      )}
                      {state && state !== "accepted" && (
                        <PackageAction
                          orderId={orderId}
                          packageId={pack.id}
                          intent="reconcile"
                        >
                          Conferir despacho
                        </PackageAction>
                      )}
                      {states &&
                        !state &&
                        pack.dispatchable &&
                        selected?.id !== pack.id && (
                          <Link
                            className="button-secondary"
                            prefetch={false}
                            href={`${path}?pacote=${pack.id}#logistica`}
                          >
                            Opções de despacho
                          </Link>
                        )}
                    </div>
                    {selected?.id === pack.id && (
                      <DispatchForm
                        orderId={orderId}
                        packageId={pack.id}
                        options={options}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <form action={`${path}#logistica`} method="get">
            <button
              className="button-secondary"
              type="submit"
              name="rastreio"
              value="1"
            >
              Atualizar rastreamento
            </button>
          </form>
          {showTracking && timeline?.length ? (
            <ul
              className="grid gap-1 text-sm text-muted"
              aria-label="Rastreamento do pedido"
            >
              {timeline.map(({ id, time, description }) => (
                <li key={id}>
                  <time dateTime={new Date(time).toISOString()}>
                    {dateTime.format(time)}
                  </time>{" "}
                  · {description}
                </li>
              ))}
            </ul>
          ) : (
            showTracking && (
              <p className="text-sm text-muted">
                Rastreamento indisponível no TikTok.
              </p>
            )
          )}
        </>
      )}
    </section>
  );
}
