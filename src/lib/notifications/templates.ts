import type {
  TikTokNotificationKind,
  TransactionalEmailKind,
} from "@/db/schema/enums";
import {
  ADMINISTRATIVE_NOTIFICATION_KINDS,
  type AdministrativeEmailConfiguration,
} from "@/lib/notifications/administrative-email";
import type {
  TikTokNotificationJob,
  TransactionalEmailContent,
  TransactionalEmailJob,
  TransactionalEmailMessage,
  TransactionalEmailTemplateInput,
} from "@/lib/notifications/types";

const COPY: Record<
  TransactionalEmailKind,
  { subject: string; heading: string; explanation: string; status: string }
> = {
  order_awaiting_payment: {
    subject: "Pedido recebido — COLLAB LUMIAR",
    heading: "Seu pedido foi recebido",
    explanation:
      "O pedido está aguardando a confirmação segura do pagamento. A reserva não representa pagamento aprovado.",
    status: "Aguardando pagamento",
  },
  payment_confirmed: {
    subject: "Pagamento confirmado — COLLAB LUMIAR",
    heading: "Pagamento confirmado",
    explanation:
      "O provedor confirmou o pagamento e o pedido seguirá para preparação.",
    status: "Pago",
  },
  payment_not_completed: {
    subject: "Pagamento não concluído — COLLAB LUMIAR",
    heading: "O pagamento não foi concluído",
    explanation:
      "O pagamento foi recusado ou cancelado pelo provedor. Nenhuma confirmação foi registrada para este evento.",
    status: "Pagamento não concluído",
  },
  order_preparing: {
    subject: "Pedido em preparação — COLLAB LUMIAR",
    heading: "Estamos preparando seu pedido",
    explanation: "Os itens estão sendo preparados com cuidado antes do envio.",
    status: "Em preparação",
  },
  order_shipped: {
    subject: "Pedido enviado — COLLAB LUMIAR",
    heading: "Seu pedido foi enviado",
    explanation:
      "O pedido saiu para entrega. O acompanhamento aparecerá na sua conta quando houver informação confirmada.",
    status: "Enviado",
  },
  order_delivered: {
    subject: "Pedido entregue — COLLAB LUMIAR",
    heading: "Pedido entregue",
    explanation:
      "A entrega foi registrada como concluída no histórico do pedido.",
    status: "Entregue",
  },
  order_cancelled: {
    subject: "Pedido cancelado — COLLAB LUMIAR",
    heading: "Pedido cancelado",
    explanation:
      "O cancelamento foi registrado e este pedido não seguirá para pagamento ou envio.",
    status: "Cancelado",
  },
  refund_confirmed: {
    subject: "Reembolso confirmado — COLLAB LUMIAR",
    heading: "Reembolso confirmado",
    explanation:
      "O provedor confirmou o reembolso. O prazo de crédito depende da instituição de pagamento.",
    status: "Reembolsado",
  },
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function plain(value: string, maximum: number): string {
  return value
    .replace(/[\r\n\t]+/gu, " ")
    .trim()
    .slice(0, maximum);
}

function money(value: number | null): string {
  if (value === null) return "Pendente";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value / 100);
}

function assertTemplateInput(input: TransactionalEmailTemplateInput): void {
  const url = new URL(input.orderUrl);
  if (
    !new Set(["http:", "https:"]).has(url.protocol) ||
    url.username ||
    url.password ||
    !/^\/minha-conta\/pedidos\/[0-9a-f-]{36}$/u.test(url.pathname) ||
    url.search ||
    url.hash ||
    !/^[0-9a-f-]{36}$/u.test(input.orderId) ||
    input.items.some(
      (item) =>
        !plain(item.name, 180) ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity <= 0,
    ) ||
    (input.totalAmountInCents !== null &&
      (!Number.isSafeInteger(input.totalAmountInCents) ||
        input.totalAmountInCents <= 0))
  ) {
    throw new Error("Os dados da notificação transacional são inválidos.");
  }
}

export function renderTransactionalEmail(
  input: TransactionalEmailTemplateInput,
): TransactionalEmailContent {
  assertTemplateInput(input);
  const copy = COPY[input.kind];
  const name = plain(input.customerName, 160) || "cliente";
  const orderReference = input.orderId.slice(0, 8).toUpperCase();
  const destination = `${plain(input.shippingCity, 120)}/${plain(input.shippingStateCode, 2).toUpperCase()}`;
  const outcome =
    input.kind === "payment_not_completed" && input.paymentOutcome
      ? input.paymentOutcome === "rejected"
        ? "Pagamento recusado"
        : "Pagamento cancelado"
      : copy.status;
  const safeUrl = escapeHtml(input.orderUrl);
  const itemRows = input.items
    .map(
      (item) =>
        `<li style="margin:0 0 8px;">${escapeHtml(plain(item.name, 180))} · ${item.quantity} unidade(s)</li>`,
    )
    .join("");
  const textItems = input.items
    .map((item) => `- ${plain(item.name, 180)} · ${item.quantity} unidade(s)`)
    .join("\n");
  const html = `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;background:#f4e6d2;color:#302323;font-family:Arial,'Segoe UI',sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4e6d2;padding:24px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#fbf4e9;border:1px solid #d7bba3;border-radius:20px;overflow:hidden;">
          <tr><td style="background:#890e19;padding:28px 32px;color:#f4e6d2;text-align:center;">
            <p style="margin:0;font-family:Georgia,serif;font-size:30px;letter-spacing:3px;">COLLAB</p>
            <p style="margin:4px 0 0;font-size:13px;letter-spacing:5px;">LUMIAR</p>
          </td></tr>
          <tr><td style="padding:34px 30px;">
            <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Olá, ${escapeHtml(name)}.</p>
            <h1 style="margin:0 0 16px;color:#890e19;font-family:Georgia,serif;font-size:28px;line-height:1.25;">${copy.heading}</h1>
            <p style="margin:0 0 20px;font-size:16px;line-height:1.7;">${copy.explanation}</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;border:1px solid #d7bba3;border-radius:14px;">
              <tr><td style="padding:18px;">
                <p style="margin:0 0 8px;"><strong>Pedido:</strong> ${orderReference}</p>
                <p style="margin:0 0 8px;"><strong>Status:</strong> ${outcome}</p>
                <p style="margin:0 0 8px;"><strong>Total:</strong> ${money(input.totalAmountInCents)}</p>
                <p style="margin:0;"><strong>Destino:</strong> ${escapeHtml(destination)}</p>
              </td></tr>
            </table>
            <h2 style="margin:0 0 12px;color:#890e19;font-family:Georgia,serif;font-size:21px;">Itens</h2>
            <ul style="margin:0 0 24px;padding-left:20px;line-height:1.6;">${itemRows}</ul>
            <p style="margin:0 0 24px;"><a href="${safeUrl}" style="display:inline-block;border-radius:999px;background:#890e19;color:#f4e6d2;padding:14px 22px;text-decoration:none;font-weight:700;">Consultar pedido</a></p>
            <p style="margin:0;padding-top:20px;border-top:1px solid #d7bba3;font-size:12px;line-height:1.6;color:#6f5a55;">Esta mensagem reflete somente eventos confirmados no histórico da COLLAB. Não responda com senhas ou dados bancários.</p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
  const text = `COLLAB LUMIAR

Olá, ${name}.

${copy.heading}

${copy.explanation}

Pedido: ${orderReference}
Status: ${outcome}
Total: ${money(input.totalAmountInCents)}
Destino: ${destination}

Itens:
${textItems}

Consultar pedido: ${input.orderUrl}

Esta mensagem reflete somente eventos confirmados no histórico da COLLAB. Não responda com senhas ou dados bancários.`;

  return { subject: copy.subject, html, text };
}

export function administrativeOrderDetails(
  job: Pick<TransactionalEmailJob, "orderId" | "totalAmountInCents">,
  trustedOrigin: string,
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
      job.orderId,
    )
  ) {
    throw new Error("Identificador inválido para notificação administrativa.");
  }
  return {
    reference: job.orderId.slice(0, 8).toUpperCase(),
    amount: money(job.totalAmountInCents),
    url: new URL(`/admin/pedidos/${job.orderId}`, trustedOrigin).toString(),
  };
}

export function buildAdministrativeEmail(
  job: Pick<TransactionalEmailJob, "kind" | "orderId" | "totalAmountInCents">,
  configuration: Pick<
    AdministrativeEmailConfiguration,
    "recipients" | "replyTo" | "trustedOrigin"
  >,
): TransactionalEmailMessage {
  if (!ADMINISTRATIVE_NOTIFICATION_KINDS.some((kind) => kind === job.kind)) {
    throw new Error("Evento inválido para notificação administrativa.");
  }
  const title =
    job.kind === "order_awaiting_payment"
      ? "Novo pedido"
      : "Pagamento confirmado";
  const { reference, amount, url } = administrativeOrderDetails(
    job,
    configuration.trustedOrigin,
  );
  return {
    subject: `${title} · Pedido ${reference} — COLLAB LUMIAR`,
    text: `COLLAB LUMIAR\n\n${title}\nPedido ${reference}\nTotal de ${amount}\n\nAbrir pedido no painel: ${url}`,
    html: `<html lang="pt-BR"><body style="font-family:Arial,sans-serif;color:#302323;background:#fbf4e9;padding:24px"><p style="color:#890e19;font-weight:bold">COLLAB LUMIAR</p><h1>${title}</h1><p>Pedido ${reference}</p><p>Total de ${escapeHtml(amount)}</p><p><a href="${escapeHtml(url)}" style="color:#890e19">Abrir pedido no painel</a></p></body></html>`,
    to: [...configuration.recipients],
    replyTo: configuration.replyTo,
  };
}

export const TIKTOK_NOTIFICATION_LABELS = {
  tiktok_order_eligible: "Novo pedido disponível para envio",
  tiktok_order_cancelled: "Cancelamento confirmado",
  tiktok_dispatch_due: "Prazo para preparar o despacho",
  tiktok_collection_due: "Prazo para entregar à transportadora",
  tiktok_inventory_divergence: "Divergência de estoque",
  tiktok_sync_failure: "Falha de sincronização",
  tiktok_authorization_expiring: "Autorização próxima do vencimento",
} satisfies Record<TikTokNotificationKind, string>;

export function buildTikTokAdministrativeEmail(
  job: TikTokNotificationJob,
  configuration: Pick<
    AdministrativeEmailConfiguration,
    "recipients" | "replyTo" | "trustedOrigin"
  >,
): TransactionalEmailMessage {
  const title = TIKTOK_NOTIFICATION_LABELS[job.kind];
  const origin = configuration.trustedOrigin;
  const url = job.orderId
    ? administrativeOrderDetails(
        { orderId: job.orderId, totalAmountInCents: null },
        origin,
      ).url
    : new URL(
        job.kind === "tiktok_inventory_divergence"
          ? "/admin/estoque"
          : "/admin/tiktok-shop",
        origin,
      ).toString();
  const marketplace =
    job.environment === "sandbox"
      ? "TikTok Shop · ambiente de teste"
      : "TikTok Shop";
  const details = [
    job.externalShopId && `Loja ${job.externalShopId}`,
    job.externalOrderId && `Pedido ${job.externalOrderId}`,
    job.reference && `Referência ${job.reference}`,
    job.reason && `Código ${job.reason}`,
    job.deadlineAt &&
      `Prazo em ${job.deadlineAt.toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Sao_Paulo",
      })} (horário de Brasília)`,
  ].filter(Boolean);
  return {
    subject: `${title} · ${marketplace} — COLLAB LUMIAR`,
    text: [
      marketplace,
      title,
      ...details,
      "",
      `Abrir painel da COLLAB: ${url}`,
    ].join("\n"),
    html: `<html lang="pt-BR"><body style="font-family:Arial,sans-serif;color:#302323;background:#fbf4e9;padding:24px"><p style="color:#890e19;font-weight:bold">${escapeHtml(marketplace)}</p><h1>${escapeHtml(title)}</h1>${details.map((line) => `<p>${escapeHtml(String(line))}</p>`).join("")}<p><a href="${escapeHtml(url)}" style="color:#890e19">Abrir painel da COLLAB</a></p></body></html>`,
    to: [...configuration.recipients],
    replyTo: configuration.replyTo,
  };
}
