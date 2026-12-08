import "server-only";

import { and, eq, lt, sql } from "drizzle-orm";

import {
  salesChannelConnections as connections,
  salesChannelOrders,
  salesChannelSyncState as syncState,
} from "@/db/schema/sales-channels";
import { tiktokShopAuthorizations as authorizations } from "@/db/schema/tiktok-shop";
import { tiktokShopWebhookEvents as events } from "@/db/schema/tiktok-shop-webhooks";
import { enqueueTikTokNotification } from "@/lib/notifications/tiktok";
import {
  drainPersistentQueue,
  MAX_QUEUE_ATTEMPTS,
  nextQueueAttemptAt,
  QUEUE_LEASE_MS,
} from "@/lib/queues/processor";
import type { database } from "@/lib/server/database";
import { applyTikTokAfterSale } from "./after-sales";
import {
  type AfterSale,
  searchTikTokAfterSales,
  TikTokAfterSaleError,
} from "./after-sales-api";
import type { TikTokShopTarget } from "./authorization-settings";
import type { OrderImportAccess } from "./order-detail";
import { TIKTOK_WEBHOOK_TYPE, type TikTokShopWebhookEvent } from "./webhook";

type Database = typeof database;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type EventRow = typeof events.$inferSelect;
type Resource = (typeof syncState.$inferSelect)["resource"];
type Job = {
  id: string;
  attempt: number;
  event_type: number;
  resource_id: string | null;
  updated_at: string | null;
};
type GetAfterSalesAccess = () => Promise<OrderImportAccess>;
type Disposition = "processed" | "unknown_topic" | "stale_event";

const claimScope = (target: TikTokShopTarget) =>
  and(
    eq(events.environment, target.environment),
    eq(events.externalShopId, target.externalShopId),
  );

const ownsJob = (job: Job) =>
  and(
    eq(events.id, job.id),
    eq(events.status, "processing"),
    eq(events.attemptsCount, job.attempt),
  );

export async function enqueueTikTokShopWebhook(
  db: Database,
  target: TikTokShopTarget,
  event: TikTokShopWebhookEvent,
): Promise<void> {
  const knownShop = event.externalShopId === target.externalShopId;
  await db
    .insert(events)
    .values({
      ...event,
      environment: target.environment,
      status: knownShop ? "pending" : "ignored",
      completedAt: knownShop ? null : sql`clock_timestamp()`,
      lastErrorCode: knownShop ? null : "UNKNOWN_SHOP",
    })
    .onConflictDoNothing();
}

async function claim(
  db: Database,
  target: TikTokShopTarget,
  now: Date,
  includeAfterSales: boolean,
): Promise<Job | null> {
  const at = now.toISOString();
  const [job] = await db.execute<Job>(sql`
    WITH candidate AS (
      SELECT id FROM tiktok_shop_webhook_events
      WHERE environment = ${target.environment}
        AND external_shop_id = ${target.externalShopId}
        AND status IN ('pending', 'retry_scheduled')
        AND (${includeAfterSales} OR event_type NOT IN (${TIKTOK_WEBHOOK_TYPE.cancellationStatus}, ${TIKTOK_WEBHOOK_TYPE.returnStatus}))
        AND next_attempt_at <= ${at}
      ORDER BY next_attempt_at, created_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE tiktok_shop_webhook_events AS event
    SET status = 'processing',
        attempts_count = event.attempts_count + 1,
        processing_started_at = ${at},
        last_error_code = NULL
    FROM candidate
    WHERE event.id = candidate.id
    RETURNING event.id, event.attempts_count AS attempt, event.event_type, event.resource_id, event.resource_updated_at::text AS updated_at
  `);
  return job ?? null;
}

async function recover(db: Database, target: TikTokShopTarget, now: Date) {
  const limitReached = sql`${events.attemptsCount} >= ${MAX_QUEUE_ATTEMPTS}`;
  const interrupted = await db
    .update(events)
    .set({
      status: sql`CASE WHEN ${limitReached} THEN 'failed' ELSE 'retry_scheduled' END`,
      nextAttemptAt: now,
      processingStartedAt: null,
      completedAt: sql`CASE WHEN ${limitReached} THEN clock_timestamp() ELSE NULL END`,
      lastErrorCode: "PROCESSING_INTERRUPTED",
    })
    .where(
      and(
        claimScope(target),
        eq(events.status, "processing"),
        lt(
          events.processingStartedAt,
          new Date(now.getTime() - QUEUE_LEASE_MS),
        ),
      ),
    )
    .returning({ id: events.id });
  return interrupted.length;
}

class RetryableWebhookError extends Error {
  constructor(
    readonly code: "CONNECTION_UNAVAILABLE" | "AUTHORIZATION_IN_PROGRESS",
  ) {
    super(code);
  }
}

function reconciliationResource(eventType: number): Resource | undefined {
  switch (eventType) {
    case TIKTOK_WEBHOOK_TYPE.orderStatus:
      return "orders";
    case TIKTOK_WEBHOOK_TYPE.productStatus:
    case TIKTOK_WEBHOOK_TYPE.productCategory:
      return "catalog";
    case TIKTOK_WEBHOOK_TYPE.inventoryChanged:
      return "inventory";
  }
}

async function requestReconciliation(
  tx: Transaction,
  connectionId: string,
  resource: Resource,
) {
  await tx
    .insert(syncState)
    .values({
      connectionId,
      resource,
      reconcileRequestedAt: sql`clock_timestamp()`,
    })
    .onConflictDoUpdate({
      target: [syncState.connectionId, syncState.resource],
      set: {
        reconcileRequestedAt: sql`GREATEST(${syncState.reconcileRequestedAt}, excluded.reconcile_requested_at)`,
      },
    });
}

async function applyEvent(
  tx: Transaction,
  target: TikTokShopTarget,
  event: EventRow,
  afterSale?: { connectionId: string; data: AfterSale },
): Promise<Disposition> {
  const resource = reconciliationResource(event.eventType);
  const revocation =
    event.eventType === TIKTOK_WEBHOOK_TYPE.sellerDeauthorization;
  const authorizationExpiring =
    event.eventType === TIKTOK_WEBHOOK_TYPE.authorizationExpiration;
  if (!resource && !revocation && !afterSale && !authorizationExpiring)
    return "unknown_topic";
  const [connection] = await tx
    .select({ id: connections.id, status: connections.status })
    .from(connections)
    .where(
      and(
        eq(connections.channelCode, "tiktok_shop"),
        eq(connections.environment, target.environment),
        eq(connections.externalShopId, target.externalShopId),
      ),
    )
    // Keep status changes serialized without blocking outbox foreign-key checks.
    .for("no key update");
  if (!connection) throw new RetryableWebhookError("CONNECTION_UNAVAILABLE");
  if (revocation) return revokeConnection(tx, connection.id, event.eventAt);
  if (authorizationExpiring) {
    if (connection.status !== "active") return "stale_event";
    const deadlineAt = event.resourceUpdatedAt;
    if (!deadlineAt) return "unknown_topic";
    const [authorization] = await tx
      .select({ authorizedAt: authorizations.authorizedAt })
      .from(authorizations)
      .where(eq(authorizations.connectionId, connection.id));
    if (
      !authorization?.authorizedAt ||
      event.eventAt.getTime() / 1000 <
        Math.floor(authorization.authorizedAt.getTime() / 1000)
    ) {
      return "stale_event";
    }
    await enqueueTikTokNotification(tx, {
      connectionId: connection.id,
      kind: "tiktok_authorization_expiring",
      key: `expiration:${deadlineAt.getTime() / 1000}`,
      deadlineAt,
    });
    return "processed";
  }
  if (afterSale) {
    if (
      connection.status !== "active" ||
      connection.id !== afterSale.connectionId
    )
      throw new RetryableWebhookError("CONNECTION_UNAVAILABLE");
    await applyTikTokAfterSale(tx, connection.id, afterSale.data);
    return "processed";
  }
  if (connection.status !== "active" || !resource) {
    throw new RetryableWebhookError("CONNECTION_UNAVAILABLE");
  }
  if (resource === "orders") {
    if (!event.resourceId || !event.resourceUpdatedAt) return "unknown_topic";
    const [observed] = await tx
      .insert(salesChannelOrders)
      .values({
        connectionId: connection.id,
        externalOrderId: event.resourceId,
        webhookUpdatedAt: event.resourceUpdatedAt,
      })
      .onConflictDoUpdate({
        target: [
          salesChannelOrders.connectionId,
          salesChannelOrders.externalOrderId,
        ],
        set: { webhookUpdatedAt: sql`excluded.webhook_updated_at` },
        setWhere: sql`${salesChannelOrders.webhookUpdatedAt} IS NULL
        OR ${salesChannelOrders.webhookUpdatedAt} <= excluded.webhook_updated_at`,
      })
      .returning({ externalOrderId: salesChannelOrders.externalOrderId });
    if (!observed) return "stale_event";
  }
  // Catalog and inventory events are reconciliation signals. They never push
  // a webhook snapshot or delta into the COLLAB catalog or available stock.
  await requestReconciliation(tx, connection.id, resource);
  return "processed";
}

async function revokeConnection(
  tx: Transaction,
  connectionId: string,
  eventAt: Date,
): Promise<Disposition> {
  const [authorization] = await tx
    .select({
      authorizedAt: authorizations.authorizedAt,
      authorizing: sql<boolean>`COALESCE(${authorizations.operationKind} = 'authorize'
      AND ${authorizations.operationUntil} > clock_timestamp(), false)`,
    })
    .from(authorizations)
    .where(eq(authorizations.connectionId, connectionId));
  if (authorization?.authorizing) {
    throw new RetryableWebhookError("AUTHORIZATION_IN_PROGRESS");
  }
  const authorizedAt = authorization?.authorizedAt?.getTime();
  if (
    authorizedAt !== undefined &&
    eventAt.getTime() / 1_000 < Math.floor(authorizedAt / 1_000)
  ) {
    return "stale_event";
  }
  await tx
    .update(authorizations)
    .set({
      sealedCredentials: null,
      shopName: null,
      accessExpiresAt: null,
      refreshExpiresAt: null,
      operationId: null,
      operationUntil: null,
      operationKind: null,
    })
    .where(eq(authorizations.connectionId, connectionId));
  await tx
    .update(connections)
    .set({ status: "revoked" })
    .where(eq(connections.id, connectionId));
  return "processed";
}

async function processClaim(
  db: Database,
  target: TikTokShopTarget,
  job: Job,
  now: Date,
  getAfterSalesAccess?: GetAfterSalesAccess,
) {
  try {
    const afterSaleKind =
      job.event_type === TIKTOK_WEBHOOK_TYPE.cancellationStatus
        ? "cancellation"
        : job.event_type === TIKTOK_WEBHOOK_TYPE.returnStatus
          ? "return"
          : undefined;
    let afterSale: { connectionId: string; data: AfterSale } | undefined;
    if (afterSaleKind && getAfterSalesAccess && job.resource_id) {
      const access = await getAfterSalesAccess();
      const cases = await searchTikTokAfterSales(access, afterSaleKind, {
        caseId: job.resource_id,
      });
      if (
        cases.length !== 1 ||
        (job.updated_at &&
          Date.parse(cases[0].updatedAt) < Date.parse(job.updated_at))
      ) {
        throw new TikTokAfterSaleError("AFTER_SALE_DETAIL_BEHIND_WEBHOOK");
      }
      afterSale = { connectionId: access.connectionId, data: cases[0] };
    }
    return await db.transaction(async (tx) => {
      const [event] = await tx
        .select()
        .from(events)
        .where(ownsJob(job))
        .for("update");
      if (!event) return false;
      const disposition = await applyEvent(tx, target, event, afterSale);
      await tx
        .update(events)
        .set({
          status: disposition === "processed" ? "processed" : "ignored",
          processingStartedAt: null,
          completedAt: sql`clock_timestamp()`,
          lastErrorCode:
            disposition === "processed" ? null : disposition.toUpperCase(),
        })
        .where(ownsJob(job));
      return true;
    });
  } catch (error) {
    // The transaction has already rolled back the event and all domain effects.
    const exhausted = job.attempt >= MAX_QUEUE_ATTEMPTS;
    const code =
      error instanceof RetryableWebhookError ||
      error instanceof TikTokAfterSaleError
        ? error.code
        : "PROCESSING_FAILED";
    await db
      .update(events)
      .set({
        status: exhausted ? "failed" : "retry_scheduled",
        processingStartedAt: null,
        completedAt: exhausted ? sql`clock_timestamp()` : null,
        lastErrorCode: code,
        nextAttemptAt: nextQueueAttemptAt(job.attempt, now),
      })
      .where(ownsJob(job));
    return false;
  }
}

export function processTikTokShopWebhooks(
  db: Database,
  target: TikTokShopTarget,
  options: {
    now?: Date;
    limit?: number;
    getAfterSalesAccess?: GetAfterSalesAccess;
  } = {},
) {
  return drainPersistentQueue({
    ...options,
    reconcileStale: (now) => recover(db, target, now),
    claim: (now) =>
      claim(db, target, now, Boolean(options.getAfterSalesAccess)),
    handle: (job, now) =>
      processClaim(db, target, job, now, options.getAfterSalesAccess),
  });
}
