import assert from "node:assert/strict";
import test from "node:test";

import type { TransactionalEmailKind } from "@/db/schema/enums";
import {
  processTransactionalEmailQueue,
  type TransactionalEmailQueue,
} from "@/lib/notifications/processor";
import { renderTransactionalEmail } from "@/lib/notifications/templates";
import {
  createResendTransactionalEmailTransport,
  type TransactionalEmailTransport,
  TransactionalEmailTransportError,
} from "@/lib/notifications/transport";
import type {
  TransactionalEmailAttemptOutcome,
  TransactionalEmailJob,
} from "@/lib/notifications/types";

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
