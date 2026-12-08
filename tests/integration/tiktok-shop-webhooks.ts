import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";

import * as schema from "@/db/schema";
import { processTransactionalEmailQueue } from "@/lib/notifications/processor";
import { createTransactionalEmailQueue } from "@/lib/notifications/repository";
import { buildTikTokAdministrativeEmail } from "@/lib/notifications/templates";
import { TransactionalEmailTransportError } from "@/lib/notifications/transport";
import {
  receiveTikTokShopWebhook,
  TIKTOK_WEBHOOK_TYPE,
  type TikTokShopWebhookEvent,
  verifyTikTokShopWebhookSignature,
} from "@/lib/server/tiktok-shop/webhook";
import {
  enqueueTikTokShopWebhook,
  processTikTokShopWebhooks,
} from "@/lib/server/tiktok-shop/webhook-queue";

const target = { environment: "sandbox", externalShopId: "75390011" } as const;
const appKey = "MOCK_WEBHOOK_APP";
const appSecret = "MOCK_WEBHOOK_SECRET";

function signature(body: string) {
  return createHmac("sha256", appSecret)
    .update(appKey + body, "utf8")
    .digest("hex");
}

export async function checkTikTokShopWebhooksWithMock(sql: Sql) {
  const db = drizzle({ client: sql, schema });
  const connectionId = randomUUID();
  const timestamp = Math.floor(Date.now() / 1_000);
  const worker = (now = new Date(Date.now() + 1_000)) =>
    processTikTokShopWebhooks(db, target, { now });
  const persist = (event: TikTokShopWebhookEvent) =>
    enqueueTikTokShopWebhook(db, target, event);
  function send(body: string, auth = signature(body), persistEvent = persist) {
    return receiveTikTokShopWebhook(
      new Request("https://example.invalid/api/webhooks/tiktok-shop", {
        method: "POST",
        body,
        headers: { authorization: auth, "content-type": "application/json" },
      }),
      { appKey, appSecret, persist: persistEvent },
    );
  }
  const body = (
    type: number,
    id: string,
    data: Record<string, unknown>,
    at = timestamp,
    shopId: string = target.externalShopId,
  ) =>
    JSON.stringify({
      type,
      tts_notification_id: id,
      shop_id: shopId,
      timestamp: at,
      data,
    });
  const order = (id: string, orderId: string, updateTime: number) =>
    body(TIKTOK_WEBHOOK_TYPE.orderStatus, id, {
      order_id: orderId,
      order_status: "AWAITING_SHIPMENT",
      update_time: updateTime,
      recipient_info: { email: "pii-mock@example.invalid" },
    });
  const readEvent = async (notificationId: string) => {
    const [event] = await sql`
      SELECT * FROM tiktok_shop_webhook_events
      WHERE environment = 'sandbox' AND delivery_key = ${`notification:${notificationId}`}
    `;
    return event;
  };
  const readOrder = async (orderId: string) => {
    const [row] = await sql`
      SELECT order_id, remote_updated_at, webhook_updated_at
      FROM sales_channel_orders WHERE connection_id = ${connectionId} AND external_order_id = ${orderId}
    `;
    return row;
  };
  const businessCounts = () => sql`
    SELECT (SELECT count(*) FROM orders) AS orders,
      (SELECT count(*) FROM stock_reservations) AS reservations,
      (SELECT count(*) FROM payment_attempts) AS payments
  `;
  const initialCounts = await businessCounts();

  const officialBody =
    '{"type":1,"tts_notification_id":"7380066284010030890","shop_id":"7495540735365777507","timestamp":1718305585,"data":{"is_on_hold_order":true,"order_id":"576653688135258178","order_status":"UNPAID","update_time":1718305585}}';
  assert.ok(
    verifyTikTokShopWebhookSignature(
      "abcdef",
      "123",
      Buffer.from(officialBody),
      "5dec0f11ec2f6783b8deee53c9ffbf8d024302f7c7e7fa55a35d17629031ac05",
    ),
  );

  await sql`
    INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
    VALUES (${connectionId}, 'tiktok_shop', 'sandbox', ${target.externalShopId}, 'active')
  `;
  await sql`
    INSERT INTO tiktok_shop_authorizations
      (connection_id, sealed_credentials, shop_name, access_expires_at, refresh_expires_at, authorized_at)
    VALUES (${connectionId}, 'MOCK_ENVELOPE', '[MOCK] Webhooks', now() + interval '1 day',
      now() + interval '2 days', to_timestamp(${timestamp - 30}))
  `;

  const newer = order("newer", "order-A", timestamp - 1);
  assert.equal((await send(`${newer}\n`, signature(newer))).status, 401);
  assert.equal(await readEvent("newer"), undefined);
  assert.equal((await send("{")).status, 400);
  assert.equal(
    (
      await send(newer, signature(newer), async () => {
        throw new Error("MOCK_DB_OUTAGE");
      })
    ).status,
    503,
  );
  assert.equal(await readEvent("newer"), undefined);

  const responses = await Promise.all([send(newer), send(newer)]);
  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200],
  );
  const receipt = await readEvent("newer");
  assert.equal(receipt?.status, "pending");
  assert.doesNotMatch(JSON.stringify(receipt), /pii-mock|recipient_info/);
  const [copies] =
    await sql`SELECT count(*)::int AS count FROM tiktok_shop_webhook_events WHERE delivery_key = 'notification:newer'`;
  assert.equal(copies?.count, 1);
  assert.equal(await readOrder("order-A"), undefined);
  const parallel = await Promise.all([worker(), worker()]);
  assert.equal(
    parallel.reduce((total, result) => total + result.succeeded, 0),
    1,
  );
  const firstOrder = await readOrder("order-A");
  assert.equal(
    firstOrder ? new Date(firstOrder.webhook_updated_at).getTime() : undefined,
    (timestamp - 1) * 1_000,
  );
  assert.equal(firstOrder?.order_id, null);
  assert.equal(firstOrder?.remote_updated_at, null);

  const backlog = [
    order("stale", "order-A", timestamp - 50),
    order("other", "order-B", timestamp - 60),
    body(TIKTOK_WEBHOOK_TYPE.productStatus, "product", { product_id: "456" }),
    body(TIKTOK_WEBHOOK_TYPE.inventoryChanged, "inventory", {
      event_id: "MOCK_INVENTORY_CHANGED",
      sku_id: "789",
    }),
    body(TIKTOK_WEBHOOK_TYPE.inventoryChanged, "inventory-repeat", {
      event_id: "MOCK_INVENTORY_CHANGED",
      sku_id: "789",
    }),
    body(1000, "unknown", {}),
    body(
      TIKTOK_WEBHOOK_TYPE.orderStatus,
      "unknown-shop",
      { order_id: "order-C", order_status: "UNPAID", update_time: timestamp },
      timestamp,
      "99999",
    ),
  ];
  for (const event of backlog) assert.equal((await send(event)).status, 200);
  assert.equal((await worker()).succeeded, 5);
  assert.equal((await readEvent("stale"))?.last_error_code, "STALE_EVENT");
  assert.deepEqual(await readOrder("order-A"), firstOrder);
  assert.ok(await readOrder("order-B"));
  assert.equal((await readEvent("unknown"))?.last_error_code, "UNKNOWN_TOPIC");
  assert.equal(
    (await readEvent("unknown-shop"))?.last_error_code,
    "UNKNOWN_SHOP",
  );
  assert.equal(await readOrder("order-C"), undefined);
  const syncRows = await sql`
    SELECT resource, watermark_at, reconcile_requested_at, cursor
    FROM sales_channel_sync_state WHERE connection_id = ${connectionId} ORDER BY resource
  `;
  assert.deepEqual(
    syncRows.map((row) => row.resource),
    ["catalog", "inventory", "orders"],
  );
  for (const row of syncRows) {
    assert.ok(row.reconcile_requested_at);
    assert.equal(row.watermark_at, null);
    assert.equal(row.cursor, null);
  }

  assert.equal((await send(order("fault", "order-D", timestamp))).status, 200);
  const failureNow = new Date(Date.now() + 1_000);
  await sql.unsafe(`
    CREATE FUNCTION mock_webhook_atomic_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'MOCK_ATOMIC_FAILURE';
    END; $$;
    CREATE TRIGGER mock_webhook_atomic_failure BEFORE INSERT OR UPDATE
    ON sales_channel_sync_state FOR EACH ROW EXECUTE FUNCTION mock_webhook_atomic_failure();
  `);
  try {
    assert.equal((await worker(failureNow)).failed, 1);
    assert.equal(await readOrder("order-D"), undefined);
    const failed = await readEvent("fault");
    assert.equal(failed?.status, "retry_scheduled");
    assert.equal(failed?.attempts_count, 1);
    assert.equal(failed?.last_error_code, "PROCESSING_FAILED");
    assert.equal(
      failed ? new Date(failed.next_attempt_at).getTime() : undefined,
      failureNow.getTime() + 5 * 60_000,
    );
    assert.equal((await worker(failureNow)).processed, 0);
  } finally {
    await sql.unsafe(`
      DROP TRIGGER mock_webhook_atomic_failure ON sales_channel_sync_state;
      DROP FUNCTION mock_webhook_atomic_failure();
    `);
  }
  assert.equal(
    (await worker(new Date(failureNow.getTime() + 5 * 60_000))).succeeded,
    1,
  );
  assert.ok(await readOrder("order-D"));
  assert.equal((await readEvent("fault"))?.attempts_count, 2);

  for (const id of ["interrupted", "exhausted"])
    assert.equal((await send(order(id, id, timestamp))).status, 200);
  await sql`
    UPDATE tiktok_shop_webhook_events
    SET status = 'processing', attempts_count = CASE WHEN delivery_key = 'notification:exhausted' THEN 5 ELSE 1 END,
      processing_started_at = now() - interval '16 minutes'
    WHERE delivery_key IN ('notification:interrupted', 'notification:exhausted')
  `;
  const recovered = await worker();
  assert.equal(recovered.reconciled, 2);
  assert.equal(recovered.succeeded, 1);
  assert.ok(await readOrder("interrupted"));
  assert.equal((await readEvent("interrupted"))?.attempts_count, 2);
  assert.equal((await readEvent("exhausted"))?.status, "failed");
  assert.equal(await readOrder("exhausted"), undefined);
  const syncNotifications = () => sql`
    SELECT tiktok_reference, tiktok_reason FROM transactional_email_outbox
    WHERE tiktok_connection_id = ${connectionId} AND kind = 'tiktok_sync_failure'
    ORDER BY tiktok_reference
  `;
  assert.equal((await syncNotifications()).length, 1);
  const updateCatalogFailure = (code: string | null) => sql`
    UPDATE sales_channel_sync_state SET last_error_code = ${code}
    WHERE connection_id = ${connectionId} AND resource = 'catalog'
  `;
  await updateCatalogFailure("MOCK_TEMPORARY");
  await updateCatalogFailure("MOCK_TEMPORARY");
  assert.equal((await syncNotifications()).length, 2);
  await updateCatalogFailure(null);
  await updateCatalogFailure("MOCK_TEMPORARY");
  assert.equal((await syncNotifications()).length, 3);

  const expiry = timestamp + 10 * 86400;
  const expiryEvent = (id: string, expirationTime: string, at = timestamp) =>
    body(
      TIKTOK_WEBHOOK_TYPE.authorizationExpiration,
      id,
      {
        expiration_time: expirationTime,
        message: "MOCK_PROVIDER_MESSAGE_MUST_NOT_LEAK",
      },
      at,
    );
  assert.equal(
    (await send(expiryEvent("expiration-invalid", "invalid"))).status,
    400,
  );
  assert.equal(
    (
      await send(
        expiryEvent("expiration-old", String(expiry - 1), timestamp - 60),
      )
    ).status,
    200,
  );
  const delivery = expiryEvent("expiration-one", String(expiry));
  assert.equal((await send(delivery, "0".repeat(64))).status, 401);
  for (const event of [
    delivery,
    delivery,
    expiryEvent("expiration-two", String(expiry)),
  ]) {
    assert.equal((await send(event)).status, 200);
  }
  assert.equal((await worker()).succeeded, 3);
  assert.equal(
    (await readEvent("expiration-old"))?.last_error_code,
    "STALE_EVENT",
  );
  const expiryJobs = () => sql`
    SELECT id, status, tiktok_deadline_at FROM transactional_email_outbox
    WHERE tiktok_connection_id = ${connectionId} AND kind = 'tiktok_authorization_expiring'
    ORDER BY tiktok_deadline_at
  `;
  const [queued] = await expiryJobs();
  assert.equal((await expiryJobs()).length, 1);
  assert.equal(Date.parse(queued?.tiktok_deadline_at ?? ""), expiry * 1000);

  const trustedOrigin = "https://example.invalid";
  const queue = createTransactionalEmailQueue(
    db,
    trustedOrigin,
    ["tiktok_authorization_expiring"],
    true,
  );
  const deliveryIds: string[] = [];
  function sendPending(now: Date) {
    return processTransactionalEmailQueue({
      queue,
      now,
      prepareMessage(job) {
        assert.ok("channel" in job);
        return buildTikTokAdministrativeEmail(job, {
          recipients: [
            "admin-one@example.invalid",
            "admin-two@example.invalid",
          ],
          trustedOrigin,
          replyTo: "reply@example.invalid",
        });
      },
      transport: {
        async send(message, idempotencyKey) {
          deliveryIds.push(idempotencyKey);
          assert.match(message.subject, /TikTok Shop.*ambiente de teste/);
          assert.match(message.text, /horário de Brasília/);
          assert.doesNotMatch(
            message.text,
            /MOCK_PROVIDER_MESSAGE|MOCK_ENVELOPE/,
          );
          if (deliveryIds.length === 1) {
            throw new TransactionalEmailTransportError(
              "temporary",
              "MOCK_TEMPORARY",
            );
          }
          return { providerMessageId: "MOCK_TIKTOK_MESSAGE" };
        },
      },
    });
  }
  const sendingNow = new Date(Date.now() + 2000);
  const firstSend = await Promise.all([
    sendPending(sendingNow),
    sendPending(sendingNow),
  ]);
  assert.equal(
    firstSend.reduce((total, result) => total + result.failed, 0),
    1,
  );
  assert.equal((await expiryJobs())[0]?.status, "retry_scheduled");
  assert.equal((await sendPending(sendingNow)).processed, 0);
  assert.equal(
    (await sendPending(new Date(sendingNow.getTime() + 5 * 60_000))).accepted,
    1,
  );
  assert.deepEqual(deliveryIds, [queued.id, queued.id]);
  const attempts = await sql`SELECT result FROM transactional_email_attempts
    WHERE outbox_id = ${queued.id} ORDER BY attempt_number`;
  assert.deepEqual(
    attempts.map(({ result }) => result),
    ["temporary_failure", "accepted"],
  );

  assert.equal(
    (await send(expiryEvent("expiration-claim", String(expiry + 1)))).status,
    200,
  );
  assert.equal((await worker()).succeeded, 1);
  const claimAt = new Date(Date.now() + 2000);
  const interrupted = await queue.claim(claimAt);
  assert.ok(interrupted);
  assert.equal(
    (await sendPending(new Date(claimAt.getTime() + 16 * 60_000))).reconciled,
    1,
  );
  assert.equal((await expiryJobs())[1]?.status, "reconciliation_required");
  assert.equal(deliveryIds.length, 2);
  assert.equal(
    (
      await send(
        expiryEvent("expiration-before-revocation", String(expiry + 2)),
      )
    ).status,
    200,
  );
  assert.equal((await worker()).succeeded, 1);

  assert.equal(
    (
      await send(
        body(
          TIKTOK_WEBHOOK_TYPE.sellerDeauthorization,
          "old-revocation",
          {},
          timestamp - 60,
        ),
      )
    ).status,
    200,
  );
  assert.equal((await worker()).succeeded, 1);
  assert.equal(
    (await readEvent("old-revocation"))?.last_error_code,
    "STALE_EVENT",
  );
  assert.equal(
    (
      await send(
        body(TIKTOK_WEBHOOK_TYPE.sellerDeauthorization, "revocation", {}),
      )
    ).status,
    200,
  );
  assert.equal((await worker()).succeeded, 1);
  const [revoked] = await sql`
    SELECT status, sealed_credentials FROM sales_channel_connections JOIN tiktok_shop_authorizations
      ON connection_id = sales_channel_connections.id WHERE id = ${connectionId}
  `;
  assert.deepEqual(revoked, { status: "revoked", sealed_credentials: null });
  assert.deepEqual(
    (await expiryJobs()).map(({ status }) => status),
    ["accepted", "reconciliation_required", "suppressed"],
  );
  assert.deepEqual(
    Array.from(await businessCounts()),
    Array.from(initialCounts),
  );
}
