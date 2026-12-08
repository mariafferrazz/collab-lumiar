import { and, asc, eq, inArray, lt, type SQLWrapper, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type * as schema from "@/db/schema";
import { user } from "@/db/schema/auth";
import {
  isTikTokNotificationKind,
  type TikTokNotificationKind,
  type TransactionalEmailKind,
  type TransactionalNotificationKind,
  WHATSAPP_PAYMENT_NOTIFICATION_KINDS,
} from "@/db/schema/enums";
import {
  transactionalEmailAttempts,
  transactionalEmailOutbox,
} from "@/db/schema/notifications";
import { orderItems, orders } from "@/db/schema/orders";
import { paymentStatusEvents } from "@/db/schema/payments";
import type { TransactionalEmailQueue } from "@/lib/notifications/processor";
import { tiktokNotificationSchemaAvailable } from "@/lib/notifications/tiktok";
import type {
  EmailDeliveryJob,
  NotificationAttempt,
  TransactionalEmailAttemptOutcome,
  TransactionalEmailJob,
  TransactionalEmailQueueSummary,
} from "@/lib/notifications/types";

export type NotificationDatabase = PostgresJsDatabase<typeof schema>;

const [whatsAppOne, whatsAppTwo] = WHATSAPP_PAYMENT_NOTIFICATION_KINDS;

function filterKinds(
  column: SQLWrapper,
  kinds?: readonly TransactionalNotificationKind[],
) {
  return kinds
    ? inArray(column, [...kinds])
    : sql`${column}::text NOT IN (${whatsAppOne}, ${whatsAppTwo}) AND left(${column}::text, 7) <> 'tiktok_'`;
}

export async function notificationsSchemaAvailable(
  database: NotificationDatabase,
): Promise<boolean> {
  const rows = await database.execute<{ ready: boolean }>(sql`
    SELECT
      to_regclass('public.transactional_email_outbox') IS NOT NULL
      AND to_regclass('public.transactional_email_attempts') IS NOT NULL
      AND to_regclass('public.collab_transactional_email_events') IS NOT NULL AS ready
  `);
  return rows[0]?.ready === true;
}

export async function reconcileMissingTransactionalEmails(
  database: NotificationDatabase,
  kinds?: readonly TransactionalEmailKind[],
): Promise<number> {
  const rows = await database.execute<{ total: number }>(sql`
    WITH missing AS (
      SELECT DISTINCT ON (event.order_id, event.kind) event.*
      FROM public.collab_transactional_email_events event
      JOIN public.collab_schema_migrations migration
        ON migration.migration_id = '0008_collab_transactional_notifications'
        AND event.event_at >= migration.applied_at
      WHERE event.customer_user_id IS NOT NULL AND ${filterKinds(sql`event.kind`, kinds)} AND NOT EXISTS (
        SELECT 1 FROM public.transactional_email_outbox outbox
        WHERE outbox.order_id = event.order_id AND outbox.kind = event.kind
      )
      ORDER BY event.order_id, event.kind, event.event_at,
        event.order_status_history_id, event.payment_status_event_id
    ), recovered AS (
      INSERT INTO public.transactional_email_outbox (
        id, order_id, customer_user_id, order_status_history_id, payment_status_event_id, kind
      )
      SELECT id, order_id, customer_user_id, order_status_history_id, payment_status_event_id, kind
      FROM missing
      ORDER BY event_at, id
      LIMIT 50
      ON CONFLICT (order_id, kind) DO NOTHING
      RETURNING id
    )
    SELECT count(*)::integer AS total FROM recovered
  `);
  return rows[0]?.total ?? 0;
}

export async function whatsAppNotificationsSchemaAvailable(
  database: NotificationDatabase,
) {
  const rows = await database.execute<{ ready: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.collab_schema_migrations
      WHERE migration_id = '0009_collab_whatsapp_notification_targets'
    ) AS ready
  `);
  return rows[0]?.ready === true;
}

export async function reconcileMissingWhatsAppNotifications(
  database: NotificationDatabase,
) {
  const rows = await database.execute<{ total: number }>(sql`
    WITH targets(kind) AS (VALUES
      (${whatsAppOne}::transactional_email_kind),
      (${whatsAppTwo}::transactional_email_kind)
    ), missing AS (
      SELECT source.order_id, source.customer_user_id, source.order_status_history_id, targets.kind
      FROM public.transactional_email_outbox source
      JOIN public.order_status_history history ON history.id = source.order_status_history_id
      JOIN public.collab_schema_migrations migration
        ON migration.migration_id = '0009_collab_whatsapp_notification_targets'
        AND history.created_at >= migration.applied_at
      CROSS JOIN targets
      WHERE source.kind = 'payment_confirmed' AND NOT EXISTS (
        SELECT 1 FROM public.transactional_email_outbox queued
        WHERE queued.order_id = source.order_id AND queued.kind = targets.kind
      )
      ORDER BY history.created_at, source.order_id, targets.kind
      LIMIT 100
    ), recovered AS (
      INSERT INTO public.transactional_email_outbox (
        id, order_id, customer_user_id, order_status_history_id, kind
      )
      SELECT md5('collab-transactional:' || order_id::text || ':' || kind::text)::uuid,
        order_id, customer_user_id, order_status_history_id, kind
      FROM missing
      ON CONFLICT (order_id, kind) DO NOTHING
      RETURNING id
    )
    SELECT count(*)::integer AS total FROM recovered
  `);
  return rows[0]?.total ?? 0;
}

export async function listOrderNotificationStates(
  database: NotificationDatabase,
  orderId: string,
): Promise<TransactionalEmailQueueSummary[]> {
  if (!(await notificationsSchemaAvailable(database))) return [];
  const siteOrder = eq(transactionalEmailOutbox.orderId, orderId);
  const orderFilter = (await tiktokNotificationSchemaAvailable(database))
    ? sql`(${siteOrder} OR EXISTS (
        SELECT 1 FROM sales_channel_orders source
        WHERE source.order_id = ${orderId}::uuid
          AND source.connection_id = transactional_email_outbox.tiktok_connection_id
          AND source.external_order_id = transactional_email_outbox.tiktok_external_order_id
      ))`
    : siteOrder;
  return database
    .select({
      id: transactionalEmailOutbox.id,
      kind: sql<
        TransactionalEmailKind | TikTokNotificationKind
      >`${transactionalEmailOutbox.kind}`,
      status: transactionalEmailOutbox.status,
      attemptsCount: transactionalEmailOutbox.attemptsCount,
      lastErrorCode: transactionalEmailOutbox.lastErrorCode,
      createdAt: transactionalEmailOutbox.createdAt,
      updatedAt: transactionalEmailOutbox.updatedAt,
    })
    .from(transactionalEmailOutbox)
    .where(
      and(
        orderFilter,
        sql`${transactionalEmailOutbox.kind}::text NOT IN (${whatsAppOne}, ${whatsAppTwo})`,
      ),
    )
    .orderBy(asc(transactionalEmailOutbox.createdAt));
}

interface ClaimedRow extends Record<string, unknown> {
  id: string;
  attempt_number: number;
  attempted_at: string;
  kind: TransactionalNotificationKind;
}

async function claimJob(
  database: NotificationDatabase,
  trustedOrigin: string,
  now: Date,
  kinds: readonly TransactionalNotificationKind[] | undefined,
  includeTikTok: true,
): Promise<EmailDeliveryJob | null>;
async function claimJob(
  database: NotificationDatabase,
  trustedOrigin: string,
  now: Date,
  kinds?: readonly Exclude<
    TransactionalNotificationKind,
    TikTokNotificationKind
  >[],
): Promise<TransactionalEmailJob | null>;
async function claimJob(
  database: NotificationDatabase,
  trustedOrigin: string,
  now: Date,
  kinds?: readonly TransactionalNotificationKind[],
  includeTikTok = false,
): Promise<EmailDeliveryJob | null> {
  const nowIso = now.toISOString();
  return database.transaction(async (transaction) => {
    const claimed = await transaction.execute<ClaimedRow>(sql`
      WITH candidate AS (
        SELECT id
        FROM transactional_email_outbox
        WHERE status IN ('pending', 'retry_scheduled')
          AND ${filterKinds(sql`kind`, kinds)}
          AND next_attempt_at <= ${nowIso}
        ORDER BY next_attempt_at, created_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE transactional_email_outbox outbox
      SET status = 'processing',
          attempts_count = outbox.attempts_count + 1,
          processing_started_at = ${nowIso},
          last_error_code = NULL
      FROM candidate
      WHERE outbox.id = candidate.id
      RETURNING outbox.id, outbox.attempts_count AS attempt_number,
        outbox.processing_started_at AS attempted_at, outbox.kind::text AS kind
    `);
    const claim = claimed[0];
    if (!claim) return null;
    const attempt = {
      id: claim.id,
      attemptNumber: claim.attempt_number,
      attemptedAt: new Date(claim.attempted_at),
    };
    if (isTikTokNotificationKind(claim.kind)) {
      if (!includeTikTok) throw new Error("Evento do TikTok fora da seleção.");
      const rows = await transaction.execute<{
        order_id: string | null;
        external_order_id: string | null;
        external_shop_id: string;
        environment: string;
        reference: string | null;
        reason: string | null;
        deadline_at: string | null;
      }>(sql`
        SELECT source.order_id, outbox.tiktok_external_order_id AS external_order_id,
          connection.external_shop_id, connection.environment,
          outbox.tiktok_reference AS reference, outbox.tiktok_reason AS reason,
          outbox.tiktok_deadline_at AS deadline_at
        FROM transactional_email_outbox outbox
        JOIN sales_channel_connections connection ON connection.id = outbox.tiktok_connection_id
        LEFT JOIN sales_channel_orders source ON source.connection_id = connection.id
          AND source.external_order_id = outbox.tiktok_external_order_id
        WHERE outbox.id = ${claim.id}::uuid
      `);
      const row = rows[0];
      if (!row) throw new Error("Evento do TikTok sem conexão.");
      return {
        ...attempt,
        channel: "tiktok_shop",
        kind: claim.kind,
        orderId: row.order_id,
        externalOrderId: row.external_order_id,
        externalShopId: row.external_shop_id,
        environment: row.environment,
        reference: row.reference,
        reason: row.reason,
        deadlineAt: row.deadline_at ? new Date(row.deadline_at) : null,
      };
    }
    const rows = await transaction
      .select({
        id: transactionalEmailOutbox.id,
        recipient: user.email,
        recipientVerified: user.emailVerified,
        customerName: user.name,
        orderId: orders.id,
        totalAmountInCents: orders.totalAmountInCents,
        shippingCity: orders.city,
        shippingStateCode: orders.stateCode,
        paymentStatus: paymentStatusEvents.normalizedStatus,
      })
      .from(transactionalEmailOutbox)
      .innerJoin(user, eq(user.id, transactionalEmailOutbox.customerUserId))
      .innerJoin(orders, eq(orders.id, transactionalEmailOutbox.orderId))
      .leftJoin(
        paymentStatusEvents,
        eq(
          paymentStatusEvents.id,
          transactionalEmailOutbox.paymentStatusEventId,
        ),
      )
      .where(eq(transactionalEmailOutbox.id, claim.id))
      .limit(1);
    const row = rows[0];
    if (!row) throw new Error("A notificação reivindicada não foi encontrada.");
    if (!row.shippingCity || !row.shippingStateCode) {
      throw new Error(
        "A notificação do site exige uma cidade e um estado de entrega.",
      );
    }
    const items = await transaction
      .select({ name: orderItems.productName, quantity: orderItems.quantity })
      .from(orderItems)
      .where(eq(orderItems.orderId, row.orderId))
      .orderBy(asc(orderItems.createdAt), asc(orderItems.id));
    return {
      ...attempt,
      kind:
        claim.kind === whatsAppOne || claim.kind === whatsAppTwo
          ? "payment_confirmed"
          : claim.kind,
      recipient: row.recipient,
      recipientVerified: row.recipientVerified,
      customerName: row.customerName,
      orderId: row.orderId,
      orderUrl: new URL(
        `/minha-conta/pedidos/${row.orderId}`,
        trustedOrigin,
      ).toString(),
      items,
      totalAmountInCents: row.totalAmountInCents,
      shippingCity: row.shippingCity,
      shippingStateCode: row.shippingStateCode,
      paymentOutcome:
        row.paymentStatus === "rejected" || row.paymentStatus === "cancelled"
          ? row.paymentStatus
          : undefined,
    };
  });
}

async function completeJob(
  database: NotificationDatabase,
  job: NotificationAttempt,
  outcome: TransactionalEmailAttemptOutcome,
): Promise<void> {
  await database.transaction(async (transaction) => {
    await transaction.insert(transactionalEmailAttempts).values({
      outboxId: job.id,
      attemptNumber: job.attemptNumber,
      result: outcome.result,
      providerMessageId: outcome.providerMessageId,
      errorCode: outcome.errorCode,
      attemptedAt: job.attemptedAt,
    });
    const status =
      outcome.result === "accepted"
        ? "accepted"
        : outcome.result === "temporary_failure" && outcome.nextAttemptAt
          ? "retry_scheduled"
          : outcome.result === "ambiguous"
            ? "reconciliation_required"
            : "failed";
    const updated = await transaction
      .update(transactionalEmailOutbox)
      .set({
        status,
        nextAttemptAt: outcome.nextAttemptAt ?? job.attemptedAt,
        providerMessageId: outcome.providerMessageId ?? null,
        lastErrorCode: outcome.errorCode ?? null,
        acceptedAt: status === "accepted" ? new Date() : null,
      })
      .where(
        and(
          eq(transactionalEmailOutbox.id, job.id),
          eq(transactionalEmailOutbox.status, "processing"),
          eq(transactionalEmailOutbox.attemptsCount, job.attemptNumber),
        ),
      )
      .returning({ id: transactionalEmailOutbox.id });
    if (!updated[0]) {
      throw new Error("A tentativa de notificação perdeu a concorrência.");
    }
  });
}

async function reconcileStale(
  database: NotificationDatabase,
  now: Date,
  kinds?: readonly TransactionalNotificationKind[],
): Promise<number> {
  const staleBefore = new Date(now.getTime() - 15 * 60_000);
  const rows = await database
    .update(transactionalEmailOutbox)
    .set({
      status: "reconciliation_required",
      lastErrorCode: "PROCESSING_INTERRUPTED",
    })
    .where(
      and(
        eq(transactionalEmailOutbox.status, "processing"),
        filterKinds(transactionalEmailOutbox.kind, kinds),
        lt(transactionalEmailOutbox.processingStartedAt, staleBefore),
      ),
    )
    .returning({ id: transactionalEmailOutbox.id });
  return rows.length;
}

export function createTransactionalEmailQueue(
  database: NotificationDatabase,
  trustedOrigin: string,
  kinds: readonly TransactionalNotificationKind[],
  includeTikTok: true,
): TransactionalEmailQueue<EmailDeliveryJob>;
export function createTransactionalEmailQueue(
  database: NotificationDatabase,
  trustedOrigin: string,
  kinds?: readonly Exclude<
    TransactionalNotificationKind,
    TikTokNotificationKind
  >[],
): TransactionalEmailQueue;
export function createTransactionalEmailQueue(
  database: NotificationDatabase,
  trustedOrigin: string,
  kinds?: readonly TransactionalNotificationKind[],
  includeTikTok?: true,
): TransactionalEmailQueue<EmailDeliveryJob> {
  return {
    reconcileStale: (now) => reconcileStale(database, now, kinds),
    claim: (now) =>
      includeTikTok
        ? claimJob(database, trustedOrigin, now, kinds, true)
        : claimJob(
            database,
            trustedOrigin,
            now,
            kinds?.filter((kind) => !isTikTokNotificationKind(kind)),
          ),
    complete: (job, outcome) => completeJob(database, job, outcome),
  };
}
