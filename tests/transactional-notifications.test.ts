import assert from "node:assert/strict";
import test from "node:test";

import type { TransactionalEmailKind } from "@/db/schema/enums";
import {
  ADMINISTRATIVE_NOTIFICATION_KINDS,
  resolveAdministrativeEmailConfiguration,
} from "@/lib/notifications/administrative-email";
import {
  processTransactionalEmailQueue,
  type TransactionalEmailQueue,
} from "@/lib/notifications/processor";
import {
  buildAdministrativeEmail,
  renderTransactionalEmail,
} from "@/lib/notifications/templates";
import {
  createResendTransactionalEmailTransport,
  type TransactionalEmailTransport,
  TransactionalEmailTransportError,
} from "@/lib/notifications/transport";
import type {
  TransactionalEmailAttemptOutcome,
  TransactionalEmailJob,
} from "@/lib/notifications/types";

import {
  createWhatsAppPaymentSender,
  resolveAdministrativeWhatsAppConfiguration,
} from "@/lib/notifications/whatsapp";

const kinds: TransactionalEmailKind[] = [
  "order_awaiting_payment",
  "payment_confirmed",
  "payment_not_completed",
  "order_preparing",
  "order_shipped",
  "order_delivered",
  "order_cancelled",
  "refund_confirmed",
];

function job(
  overrides: Partial<TransactionalEmailJob> = {},
): TransactionalEmailJob {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    kind: "payment_confirmed",
    recipient: "cliente@example.invalid",
    recipientVerified: true,
    customerName: "Cliente <COLLAB>",
    orderId: "20000000-0000-4000-8000-000000000002",
    orderUrl:
      "https://collab.example/minha-conta/pedidos/20000000-0000-4000-8000-000000000002",
    items: [{ name: "Peça & arte", quantity: 2 }],
    totalAmountInCents: 15_000,
    shippingCity: "Lumiar",
    shippingStateCode: "RJ",
    attemptNumber: 1,
    attemptedAt: new Date("2026-11-27T12:00:00.000Z"),
    ...overrides,
  };
}

class MemoryQueue implements TransactionalEmailQueue {
  readonly outcomes: TransactionalEmailAttemptOutcome[] = [];
  readonly jobs: TransactionalEmailJob[];

  constructor(...jobs: TransactionalEmailJob[]) {
    this.jobs = jobs;
  }

  async reconcileStale(): Promise<number> {
    return 0;
  }

  async claim(): Promise<TransactionalEmailJob | null> {
    return this.jobs.shift() ?? null;
  }

  async complete(
    _job: TransactionalEmailJob,
    outcome: TransactionalEmailAttemptOutcome,
  ): Promise<void> {
    this.outcomes.push(outcome);
  }
}

const administrativeInput = {
  enabled: "true",
  from: "COLLAB <notificacoes@envios.example.invalid>",
  apiKey: "fixture-not-a-real-key",
  baseURL: "https://collab.example.invalid",
  replyTo: "loja.fixture@gmail.com",
  recipientOne: "primeira@example.invalid",
  recipientTwo: "segunda@example.invalid",
};

test("envio administrativo exige ativação explícita e endereços válidos e distintos", () => {
  for (const changes of [
    { enabled: undefined },
    { enabled: "false" },
    { apiKey: undefined },
    { recipientTwo: " PRIMEIRA@example.invalid " },
    { recipientTwo: "inválido" },
    { replyTo: undefined },
    { from: "COLLAB <loja.fixture@gmail.com >" },
    { from: "onboarding@resend.dev" },
    { baseURL: "http://collab.example.invalid" },
  ]) {
    assert.equal(
      resolveAdministrativeEmailConfiguration({
        ...administrativeInput,
        ...changes,
      }),
      null,
    );
  }
});

test("envia um aviso a ambas as administradoras por evento permitido", async () => {
  const configuration =
    resolveAdministrativeEmailConfiguration(administrativeInput);
  assert.ok(configuration);
  const created = job({
    kind: "order_awaiting_payment",
    id: "10000000-0000-4000-8000-000000000002",
    recipient: "",
    recipientVerified: false,
  });
  const paid = job();
  const queue = new MemoryQueue(created, paid);
  const keys: string[] = [];
  const subjects: string[] = [];
  const transport = createResendTransactionalEmailTransport({
    configuration,
    client: {
      emails: {
        async send(message, { idempotencyKey }) {
          keys.push(idempotencyKey);
          assert.ok(message.subject);
          subjects.push(message.subject);
          assert.equal(message.from, administrativeInput.from);
          assert.deepEqual(message.to, [
            administrativeInput.recipientOne,
            administrativeInput.recipientTwo,
          ]);
          assert.equal(message.replyTo, administrativeInput.replyTo);
          const orderLink = `${administrativeInput.baseURL}/admin/pedidos/${paid.orderId}`;
          assert.ok(message.text?.includes(orderLink));
          assert.ok(message.html?.includes(orderLink));
          assert.doesNotMatch(
            `${message.text}${message.html}`,
            /cliente|rua|token/iu,
          );
          return { data: { id: "synthetic-accepted" }, error: null };
        },
      },
    },
  });
  const process = () =>
    processTransactionalEmailQueue({
      queue,
      transport,
      prepareMessage: (job) => buildAdministrativeEmail(job, configuration),
    });

  assert.equal((await process()).accepted, 2);
  assert.equal((await process()).processed, 0);
  assert.deepEqual(keys, [
    `collab-transactional/${created.id}`,
    `collab-transactional/${paid.id}`,
  ]);
  assert.match(subjects[0], /^Novo pedido/u);
  assert.match(subjects[1], /^Pagamento confirmado/u);
});

test("o renderer administrativo impede envio para os outros eventos", async () => {
  const configuration =
    resolveAdministrativeEmailConfiguration(administrativeInput);
  assert.ok(configuration);
  const otherKinds = kinds.filter(
    (kind) =>
      !ADMINISTRATIVE_NOTIFICATION_KINDS.some((allowed) => allowed === kind),
  );
  let sends = 0;
  const result = await processTransactionalEmailQueue({
    queue: new MemoryQueue(...otherKinds.map((kind) => job({ kind }))),
    transport: {
      async send() {
        sends += 1;
        return { providerMessageId: "unexpected-send" };
      },
    },
    prepareMessage: (job) => buildAdministrativeEmail(job, configuration),
  });
  assert.equal(result.failed, otherKinds.length);
  assert.equal(sends, 0);
});

const whatsAppInput = {
  enabled: "true",
  accessToken: "fixture-meta-token",
  phoneNumberId: "1234567890",
  apiVersion: "v25.0",
  templateName: "pagamento_confirmado_teste",
  recipientOne: "+12025550101",
  recipientTwo: "12025550102",
  baseURL: "https://collab.example.invalid",
};

test("WhatsApp só habilita com configuração válida e dois números distintos", () => {
  for (const change of [
    { enabled: undefined },
    { enabled: "false" },
    { accessToken: undefined },
    { phoneNumberId: "/messages" },
    { apiVersion: "latest" },
    { templateName: "Não aprovado" },
    { templateLanguage: "pt_BR outro" },
    { recipientTwo: "202-555-0102" },
    { recipientTwo: "12025550101" },
    { baseURL: "http://collab.example.invalid" },
  ]) {
    assert.equal(
      resolveAdministrativeWhatsAppConfiguration({
        ...whatsAppInput,
        ...change,
      }),
      null,
    );
  }
});

test("WhatsApp usa apenas o template oficial em duas requisições individuais", async () => {
  const configuration =
    resolveAdministrativeWhatsAppConfiguration(whatsAppInput);
  assert.ok(configuration);
  const recipients: string[] = [];
  for (const recipient of [0, 1] as const) {
    const send = createWhatsAppPaymentSender(
      configuration,
      recipient,
      async (endpoint, request) => {
        assert.equal(
          endpoint,
          "https://graph.facebook.com/v25.0/1234567890/messages",
        );
        assert.equal(request?.method, "POST");
        assert.equal(request?.redirect, "error");
        assert.equal(
          new Headers(request?.headers).get("authorization"),
          "Bearer fixture-meta-token",
        );
        assert.equal(typeof request?.body, "string");
        const body = JSON.parse(String(request?.body));
        recipients.push(body.to);
        assert.deepEqual(body, {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: configuration.recipients[recipient],
          type: "template",
          template: {
            name: whatsAppInput.templateName,
            language: { code: "pt_BR" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: "20000000" },
                  { type: "text", text: "R$\u00a0150,00" },
                  {
                    type: "text",
                    text: "https://collab.example.invalid/admin/pedidos/20000000-0000-4000-8000-000000000002",
                  },
                ],
              },
            ],
          },
        });
        return Response.json({
          messages: [{ id: `wamid.fixture_+${recipient}=` }],
        });
      },
    );
    assert.equal(
      (await send(job())).providerMessageId,
      `wamid.fixture_+${recipient}=`,
    );
    await assert.rejects(send(job({ kind: "order_awaiting_payment" })));
    await assert.rejects(send(job({ kind: "refund_confirmed" })));
    await assert.rejects(send(job({ totalAmountInCents: null })));
  }
  assert.deepEqual(recipients, ["12025550101", "12025550102"]);
});

test("WhatsApp só reagenda rejeições de limite e encaminha resultados incertos para revisão", async () => {
  const configuration =
    resolveAdministrativeWhatsAppConfiguration(whatsAppInput);
  assert.ok(configuration);
  const scenarios = [
    {
      reply: () => Response.json({ error: { code: 130429 } }, { status: 400 }),
      result: "temporary_failure",
    },
    {
      reply: () => Response.json({ error: { code: 132001 } }, { status: 404 }),
      result: "permanent_failure",
    },
    {
      reply: () => Response.json({ error: { code: 130429 } }, { status: 503 }),
      result: "ambiguous",
    },
    { reply: () => Response.json({ messages: [] }), result: "ambiguous" },
    {
      reply: () => {
        throw new Error("fixture de timeout");
      },
      result: "ambiguous",
    },
  ];
  for (const { reply, result } of scenarios) {
    const queue = new MemoryQueue(job());
    await processTransactionalEmailQueue({
      queue,
      sendJob: createWhatsAppPaymentSender(configuration, 0, async () =>
        reply(),
      ),
    });
    assert.equal(queue.outcomes[0]?.result, result);
  }
});

test("renderiza os oito eventos reais em HTML e texto responsivos", () => {
  for (const kind of kinds) {
    const content = renderTransactionalEmail(job({ kind }));
    assert.match(content.subject, /COLLAB LUMIAR/u);
    assert.match(content.html, /#890e19/u);
    assert.match(content.html, /Peça &amp; arte/u);
    assert.match(content.text, /Consultar pedido:/u);
    assert.doesNotMatch(
      `${content.html}${content.text}`,
      /artist_cost|owner_share|organizer_share|token|credencial/iu,
    );
  }
});

test("distingue recusa de cancelamento sem inventar rastreamento", () => {
  const rejected = renderTransactionalEmail(
    job({ kind: "payment_not_completed", paymentOutcome: "rejected" }),
  );
  const cancelled = renderTransactionalEmail(
    job({ kind: "payment_not_completed", paymentOutcome: "cancelled" }),
  );
  assert.match(rejected.text, /Pagamento recusado/u);
  assert.match(cancelled.text, /Pagamento cancelado/u);
  assert.doesNotMatch(rejected.text, /código de rastreamento/iu);
});

test("rejeita links externos ou rotas diferentes da conta do pedido", () => {
  assert.throws(() =>
    renderTransactionalEmail(job({ orderUrl: "https://evil.example/pedido" })),
  );
});

test("processa aceitação sem tratar como entrega", async () => {
  const queue = new MemoryQueue(job());
  const transport: TransactionalEmailTransport = {
    async send() {
      return { providerMessageId: "accepted-not-delivered" };
    },
  };
  const result = await processTransactionalEmailQueue({ queue, transport });
  assert.deepEqual(result, {
    processed: 1,
    accepted: 1,
    failed: 0,
    reconciled: 0,
  });
  assert.deepEqual(queue.outcomes, [
    { result: "accepted", providerMessageId: "accepted-not-delivered" },
  ]);
});

test("agenda falha temporária e não repete resposta ambígua", async () => {
  const temporaryQueue = new MemoryQueue(job());
  await processTransactionalEmailQueue({
    queue: temporaryQueue,
    now: new Date("2026-11-27T12:00:00.000Z"),
    transport: {
      async send() {
        throw new TransactionalEmailTransportError(
          "temporary",
          "PROVIDER_TEMPORARY_FAILURE",
        );
      },
    },
  });
  assert.equal(temporaryQueue.outcomes[0]?.result, "temporary_failure");
  assert.ok(temporaryQueue.outcomes[0]?.nextAttemptAt);

  const ambiguousQueue = new MemoryQueue(job());
  await processTransactionalEmailQueue({
    queue: ambiguousQueue,
    transport: {
      async send() {
        throw new TransactionalEmailTransportError(
          "ambiguous",
          "PROVIDER_RESPONSE_AMBIGUOUS",
        );
      },
    },
  });
  assert.equal(ambiguousQueue.outcomes[0]?.result, "ambiguous");
  assert.equal(ambiguousQueue.outcomes[0]?.nextAttemptAt, undefined);
});

test("preserva a reivindicação quando a aceitação não pode ser gravada", async () => {
  const queue = new MemoryQueue(job());
  const outcomes: TransactionalEmailAttemptOutcome[] = [];
  queue.complete = async (_job, outcome) => {
    outcomes.push(outcome);
    throw new Error("Banco indisponível");
  };

  await assert.rejects(
    processTransactionalEmailQueue({
      queue,
      transport: {
        async send() {
          return { providerMessageId: "accepted-before-db-error" };
        },
      },
    }),
    /Banco indisponível/u,
  );
  assert.deepEqual(outcomes, [
    { result: "accepted", providerMessageId: "accepted-before-db-error" },
  ]);
});

test("não envia para destinatário sem verificação", async () => {
  const queue = new MemoryQueue(job({ recipientVerified: false }));
  let sent = false;
  await processTransactionalEmailQueue({
    queue,
    transport: {
      async send() {
        sent = true;
        return { providerMessageId: "unexpected" };
      },
    },
  });
  assert.equal(sent, false);
  assert.equal(queue.outcomes[0]?.errorCode, "RECIPIENT_NOT_VERIFIED");
});

test("adaptador Resend classifica falhas sem vazar detalhes", async () => {
  const configuration = {
    from: "COLLAB <no-reply@example.invalid>",
    apiKey: "fixture-not-a-real-key",
    trustedOrigin: "https://collab.example",
  };
  const temporary = createResendTransactionalEmailTransport({
    configuration,
    client: {
      emails: {
        async send(_message, options) {
          assert.equal(
            options.idempotencyKey,
            `collab-transactional/${job().id}`,
          );
          return { data: null, error: { statusCode: 429 } };
        },
      },
    },
  });
  await assert.rejects(
    temporary.send(
      { to: job().recipient, ...renderTransactionalEmail(job()) },
      job().id,
    ),
    (error) =>
      error instanceof TransactionalEmailTransportError &&
      error.kind === "temporary",
  );

  const ambiguous = createResendTransactionalEmailTransport({
    configuration,
    client: {
      emails: {
        async send() {
          throw new Error("secret provider response");
        },
      },
    },
  });
  await assert.rejects(
    ambiguous.send(
      { to: job().recipient, ...renderTransactionalEmail(job()) },
      job().id,
    ),
    (error) =>
      error instanceof TransactionalEmailTransportError &&
      error.kind === "ambiguous" &&
      !error.message.includes("secret"),
  );
});
