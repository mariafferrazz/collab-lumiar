import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import postgres from "postgres";

import { LOCAL_PAYMENTS_REHEARSAL_MARKER } from "./lib/local-payments-migration-guard";

function rehearsalUrl(): string {
  const value = process.env.COLLAB_PAYMENTS_REHEARSAL_DATABASE_URL;
  if (
    process.env.DATABASE_ENVIRONMENT !== "test" ||
    process.env.MIGRATION_TARGET !== "local-payments-rehearsal" ||
    !value
  ) {
    throw new Error("O validador aceita somente o clone local de pagamentos.");
  }
  const url = new URL(value);
  if (
    !new Set(["postgres:", "postgresql:"]).has(url.protocol) ||
    !new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname) ||
    !url.port ||
    decodeURIComponent(url.username) !== "collab_restore_runner" ||
    decodeURIComponent(url.pathname.replace(/^\/+/, "")) !==
      "collab_restore_validation"
  ) {
    throw new Error("O destino do validador foi recusado.");
  }
  return value;
}

async function main() {
  const client = postgres(rehearsalUrl(), {
    max: 4,
    prepare: false,
    onnotice: () => undefined,
  });
  try {
    const identity = await client<
      { marker: string | null; payment_attempts: string | null }[]
    >`
      SELECT
        shobj_description(oid, 'pg_database') AS marker,
        to_regclass('public.payment_attempts')::text AS payment_attempts
      FROM pg_database
      WHERE datname = current_database()
    `;
    assert.equal(identity[0]?.marker, LOCAL_PAYMENTS_REHEARSAL_MARKER);
    assert.equal(identity[0]?.payment_attempts, "payment_attempts");

    const preserved = await client<
      { admins: number; credentials: number; sessions: number }[]
    >`
      SELECT
        (SELECT count(*)::integer FROM "user" WHERE role = 'ADMIN') AS admins,
        (SELECT count(*)::integer FROM account WHERE provider_id = 'credential') AS credentials,
        (SELECT count(*)::integer FROM session) AS sessions
    `;
    assert.equal(preserved[0]?.admins, 1);
    assert.equal(preserved[0]?.credentials, 1);

    const customerId = randomUUID();
    const orderId = randomUUID();
    const attemptId = randomUUID();
    const webhookId = randomUUID();
    const digest = createHash("sha256").update(orderId).digest("hex");
    await client`
      INSERT INTO "user" (id, name, email, email_verified, role)
      VALUES (${customerId}, 'Cliente Ensaio 0005', ${`payments-${customerId}@example.invalid`}, true, 'CUSTOMER')
    `;
    await client`
      INSERT INTO orders (
        id, customer_user_id, status, recipient_name, postal_code, street,
        number, neighborhood, city, state_code, merchandise_subtotal_in_cents,
        shipping_amount_in_cents, total_amount_in_cents, reservation_expires_at
      ) VALUES (
        ${orderId}, ${customerId}, 'awaiting_payment', 'Cliente Ensaio',
        '28616000', 'Rua Sintética', '10', 'Centro', 'Lumiar', 'RJ',
        10000, 2000, 12000, now() + interval '30 minutes'
      )
    `;
    await client`
      INSERT INTO payment_attempts (
        id, order_id, idempotency_key, request_sha256, environment,
        amount_in_cents, expires_at
      ) VALUES (
        ${attemptId}, ${orderId}, ${randomUUID()}, ${digest}, 'test', 12000,
        now() + interval '30 minutes'
      )
    `;
    await assert.rejects(
      client`
        INSERT INTO payment_attempts (
          order_id, idempotency_key, request_sha256, environment,
          amount_in_cents, expires_at
        ) VALUES (
          ${orderId}, ${randomUUID()}, ${digest}, 'test', 12000,
          now() + interval '30 minutes'
        )
      `,
    );
    await client`
      UPDATE payment_attempts
      SET status = 'preference_created', preference_id = 'pref-ensaio-0005',
          checkout_url = 'https://www.mercadopago.com.br/checkout/v1/redirect'
      WHERE id = ${attemptId}
    `;
    await client`
      INSERT INTO payment_webhook_events (
        id, provider_event_id, provider_resource_id, request_id,
        event_type, action, live_mode, signature_sha256, payload_sha256
      ) VALUES (
        ${webhookId}, 'event-ensaio-0005', 'payment-ensaio-0005',
        'request-ensaio-0005', 'payment', 'payment.updated', false,
        ${digest}, ${digest}
      )
    `;
    await assert.rejects(
      client`
        INSERT INTO payment_webhook_events (
          provider_event_id, provider_resource_id, request_id, event_type,
          action, live_mode, signature_sha256, payload_sha256
        ) VALUES (
          'event-ensaio-0005', 'other', 'other', 'payment', 'payment.updated',
          false, ${digest}, ${digest}
        )
      `,
    );
    await client`
      UPDATE payment_webhook_events
      SET processing_status = 'processed', payment_attempt_id = ${attemptId},
          processed_at = now()
      WHERE id = ${webhookId}
    `;
    await client`
      INSERT INTO payment_status_events (
        payment_attempt_id, webhook_event_id, source, provider_status,
        normalized_status, amount_in_cents, currency, payload_sha256, observed_at
      ) VALUES (
        ${attemptId}, ${webhookId}, 'webhook', 'approved', 'approved',
        12000, 'BRL', ${digest}, now()
      )
    `;
    await assert.rejects(
      client`UPDATE payment_attempts SET amount_in_cents = 1 WHERE id = ${attemptId}`,
    );
    await assert.rejects(
      client`DELETE FROM payment_status_events WHERE payment_attempt_id = ${attemptId}`,
    );

    console.log(
      `[db:local-payments:validate] Constraints, relacionamentos, idempotência, webhook e preservação do ADMIN aprovados; sessões preservadas: ${preserved[0]?.sessions ?? 0}.`,
    );
  } finally {
    await client.end({ timeout: 5 }).catch(() => undefined);
  }
}

main().catch(() => {
  console.error(
    "[db:local-payments:validate] Falha segura no clone descartável.",
  );
  process.exitCode = 1;
});
