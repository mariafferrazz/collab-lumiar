import "server-only";

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { OrderDatabase } from "@/lib/orders/repository";
import {
  drainPersistentQueue,
  nextQueueAttemptAt,
  QUEUE_LEASE_MS,
} from "@/lib/queues/processor";
import type { TikTokShopTarget } from "./authorization-settings";
import { TikTokShopError } from "./client";
import type { TikTokLogisticsConfirmation } from "./fulfillment";
import type { OrderImportAccess } from "./order-detail";
import {
  DAY_MS,
  HOUR_MS,
  type ReconciliationStep,
  readCatalogSweep,
  readLogisticsSweep,
  readOrderSweep,
  runFinanceSweep,
  runPendingPaymentsSweep,
  type TimeWindow,
} from "./reconciliation-domains";

const intervals = {
  authorization: 6 * HOUR_MS,
  orders: 10 * 60_000,
  catalog: DAY_MS,
  logistics: HOUR_MS / 2,
  finance: 6 * HOUR_MS,
  finance_payments: DAY_MS,
} as const;
type Resource = keyof typeof intervals;
type Job = {
  resource: Resource;
  connection_id: string;
  claim_id: string;
  cursor: string | null;
  watermark_at: string | null;
  window_start_at: string | null;
  window_end_at: string | null;
  reconcile_requested_at: string | null;
  attempts: number;
};

type AuthorizationOutcome =
  | "checked"
  | "busy"
  | "disconnected"
  | "reconnect"
  | "unavailable";

type Options = {
  getAccess: () => Promise<OrderImportAccess>;
  checkAuthorization: () => Promise<AuthorizationOutcome>;
  orders: boolean;
  finance: boolean;
  logistics: TikTokLogisticsConfirmation | null;
  now?: Date;
};

const owns = (job: Job) => sql`
  connection_id = ${job.connection_id} AND resource = ${job.resource} AND claim_id = ${job.claim_id}
`;

async function recover(db: OrderDatabase, connectionId: string, now: Date) {
  const rows = await db.execute(sql`
    UPDATE sales_channel_sync_state SET claim_id = NULL, claimed_at = NULL,
      last_error_code = 'RECONCILIATION_INTERRUPTED', next_attempt_at = ${now.toISOString()}
    WHERE connection_id = ${connectionId} AND claimed_at < ${new Date(now.getTime() - QUEUE_LEASE_MS).toISOString()}
    RETURNING resource
  `);
  return rows.length;
}

async function claim(
  db: OrderDatabase,
  connectionId: string,
  pending: Resource[],
  now: Date,
) {
  if (!pending.length) return null;
  const at = now.toISOString();
  const [job] = await db.execute<Job>(sql`
    WITH candidate AS (
      SELECT s.resource FROM sales_channel_sync_state s
      JOIN sales_channel_connections c ON c.id = s.connection_id AND c.status = 'active'
      LEFT JOIN tiktok_shop_authorizations a ON a.connection_id = c.id
      WHERE s.connection_id = ${connectionId} AND s.claim_id IS NULL
        AND s.resource IN (${sql.join(
          pending.map((resource) => sql`${resource}`),
          sql`, `,
        )})
        AND (
          s.next_attempt_at <= ${at}
          OR (s.attempts = 0 AND s.resource = 'catalog'
            AND s.reconcile_requested_at > COALESCE(s.last_succeeded_at, '-infinity'::timestamptz)
            AND COALESCE(s.last_succeeded_at, '-infinity'::timestamptz) <= ${new Date(now.getTime() - 15 * 60_000).toISOString()})
          OR (s.attempts = 0 AND s.resource = 'authorization' AND a.access_expires_at <= ${new Date(now.getTime() + 60_000).toISOString()})
        )
        AND (s.resource <> 'authorization' OR s.attempts > 0 OR a.checked_at IS NULL
          OR a.checked_at <= ${new Date(now.getTime() - intervals.authorization).toISOString()}
          OR a.access_expires_at <= ${new Date(now.getTime() + 60_000).toISOString()})
      ORDER BY CASE s.resource WHEN 'authorization' THEN 0 WHEN 'orders' THEN 1 ELSE 2 END, s.next_attempt_at, s.resource
      FOR UPDATE OF s SKIP LOCKED LIMIT 1
    )
    UPDATE sales_channel_sync_state s SET claim_id = ${randomUUID()}, claimed_at = ${at}, attempts = s.attempts + 1
    FROM candidate WHERE s.connection_id = ${connectionId} AND s.resource = candidate.resource
    RETURNING s.resource, s.connection_id, s.claim_id, s.cursor, s.attempts, s.watermark_at::text,
      s.window_start_at::text, s.window_end_at::text, s.reconcile_requested_at::text
  `);
  return job ?? null;
}

function newWindow(job: Job, now: Date) {
  const orders = job.resource === "orders";
  const horizon = Math.floor(
    (now.getTime() - (orders ? 2 : 15) * 60_000) / 1000,
  );
  const base = job.watermark_at
    ? Date.parse(job.watermark_at) / 1000
    : horizon - (7 * DAY_MS) / 1000;
  if (base >= horizon) return null;
  const overlap = job.watermark_at
    ? orders
      ? 10 * 60
      : (2 * DAY_MS) / 1000
    : 0;
  const to = Math.min(horizon, base + (orders ? DAY_MS : 4 * DAY_MS) / 1000);
  return { from: base - overlap, to };
}

async function pinWindow(
  db: OrderDatabase,
  job: Job,
  now: Date,
): Promise<TimeWindow | null> {
  if (job.window_start_at && job.window_end_at)
    return {
      from: Date.parse(job.window_start_at) / 1000,
      to: Date.parse(job.window_end_at) / 1000,
    };
  const window = newWindow(job, now);
  if (!window) return null;
  const [saved] = await db.execute(sql`
    UPDATE sales_channel_sync_state SET window_start_at = to_timestamp(${window.from}), window_end_at = to_timestamp(${window.to})
    WHERE ${owns(job)} RETURNING resource
  `);
  if (!saved) throw new Error("Reconciliation lease lost");
  return window;
}

async function prepareStep(
  db: OrderDatabase,
  job: Job,
  options: Options,
  now: Date,
): Promise<ReconciliationStep & { window?: TimeWindow }> {
  const getAccess = async () => {
    const access = await options.getAccess();
    if (access.connectionId !== job.connection_id)
      throw new TikTokShopError("authentication");
    return access;
  };
  switch (job.resource) {
    case "authorization": {
      const result = await options.checkAuthorization();
      if (result === "busy" || result === "unavailable")
        throw new TikTokShopError("unavailable");
      return {
        next: null,
        ...(result !== "checked" && { issue: "RECONNECT_REQUIRED" }),
      };
    }
    case "orders":
    case "finance": {
      const window = await pinWindow(db, job, now);
      if (!window) return { next: null };
      const access = await getAccess();
      const step =
        job.resource === "orders"
          ? await readOrderSweep(access, window, job.cursor)
          : await runFinanceSweep(db, access, window, now);
      return { ...step, window };
    }
    case "catalog":
      return readCatalogSweep(
        db,
        getAccess,
        job.connection_id,
        job.cursor,
        now.toISOString(),
      );
    case "logistics":
      return options.logistics
        ? readLogisticsSweep(
            db,
            getAccess,
            job.connection_id,
            options.logistics,
            job.cursor,
            now,
          )
        : { next: null };
    case "finance_payments":
      return runPendingPaymentsSweep(
        db,
        getAccess,
        job.connection_id,
        job.cursor,
        now,
      );
  }
}

function errorCode(error: unknown) {
  return error instanceof TikTokShopError
    ? `TIKTOK_${error.kind.toUpperCase()}`
    : "RECONCILIATION_FAILED";
}

async function run(db: OrderDatabase, job: Job, options: Options, now: Date) {
  const at = now.toISOString();
  try {
    const step = await prepareStep(db, job, options, now);
    // Keep backfilling one bounded window per invocation when far behind.
    const behind =
      step.window &&
      step.window.to * 1000 < now.getTime() - intervals[job.resource];
    const nextAttempt = new Date(
      now.getTime() + (step.next || behind ? 1_000 : intervals[job.resource]),
    ).toISOString();
    return await db.transaction(async (tx) => {
      const [connection] = await tx.execute<{ status: string }>(sql`
        SELECT status FROM sales_channel_connections WHERE id = ${job.connection_id} FOR SHARE
      `);
      const [lease] = await tx.execute(
        sql`SELECT 1 FROM sales_channel_sync_state WHERE ${owns(job)} FOR UPDATE`,
      );
      if (!lease) return { ok: false, affected: 0 };
      if (connection?.status !== "active" && job.resource !== "authorization")
        throw new TikTokShopError("authentication");
      const affected = step.apply ? await step.apply(tx) : 0;
      const finished = step.next === null;
      const watermark =
        finished && step.window
          ? new Date(step.window.to * 1000).toISOString()
          : null;
      await tx.execute(sql`
        UPDATE sales_channel_sync_state SET claim_id = NULL, claimed_at = NULL, attempts = 0,
          cursor = ${step.next}, last_error_code = ${step.issue ?? null}, next_attempt_at = ${nextAttempt},
          watermark_at = COALESCE(${watermark}::timestamptz, watermark_at),
          last_succeeded_at = CASE WHEN ${finished} THEN ${at}::timestamptz ELSE last_succeeded_at END,
          window_start_at = CASE WHEN ${finished} THEN NULL ELSE window_start_at END,
          window_end_at = CASE WHEN ${finished} THEN NULL ELSE window_end_at END
        WHERE ${owns(job)}
      `);
      return { ok: true, affected, ...(step.issue && { issue: step.issue }) };
    });
  } catch (error) {
    const code = errorCode(error);
    const expiredCursor =
      job.resource === "orders" &&
      (code === "TIKTOK_PAGINATION" ||
        (code === "TIKTOK_REJECTED" && job.attempts >= 3));
    const retryAfter =
      error instanceof TikTokShopError ? (error.details.retryAfterMs ?? 0) : 0;
    const retry = new Date(
      Math.max(
        nextQueueAttemptAt(job.attempts, now).getTime(),
        now.getTime() + retryAfter,
      ),
    ).toISOString();
    await db.execute(sql`
      UPDATE sales_channel_sync_state SET claim_id = NULL, claimed_at = NULL,
        last_error_code = ${code}, next_attempt_at = ${retry},
        cursor = CASE WHEN ${expiredCursor} THEN NULL ELSE cursor END
      WHERE ${owns(job)}
    `);
    return { ok: false, affected: 0, issue: code };
  }
}

export async function processTikTokReconciliation(
  db: OrderDatabase,
  target: TikTokShopTarget,
  options: Options,
) {
  const [setup] = await db.execute<{ ready: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.sales_channel_sync_state')
        AND attname = 'window_start_at' AND NOT attisdropped) AS ready
  `);
  if (!setup?.ready) return { available: false };
  const [connection] = await db.execute<{ id: string }>(sql`
    SELECT id FROM sales_channel_connections WHERE channel_code = 'tiktok_shop' AND status = 'active'
      AND external_shop_id = ${target.externalShopId} AND environment = ${target.environment}
  `);
  if (!connection) return { available: true, active: false };
  const connectionId = connection.id;
  const pending: Resource[] = ["authorization", "catalog"];
  if (options.orders) pending.push("orders");
  if (
    options.logistics?.environment === target.environment &&
    options.logistics.externalShopId === target.externalShopId
  )
    pending.push("logistics");
  if (options.finance) pending.push("finance", "finance_payments");
  const now = options.now ?? new Date();
  await db.execute(sql`
    INSERT INTO sales_channel_sync_state (connection_id, resource, next_attempt_at)
    VALUES ${sql.join(
      pending.map(
        (resource) => sql`(${connectionId}, ${resource}, ${now.toISOString()})`,
      ),
      sql`, `,
    )}
    ON CONFLICT (connection_id, resource) DO NOTHING
  `);
  const results: {
    resource: Resource;
    ok: boolean;
    affected: number;
    issue?: string;
  }[] = [];
  const report = await drainPersistentQueue({
    now,
    limit: pending.length,
    reconcileStale: (time) => recover(db, connectionId, time),
    claim: async (time) => {
      const job = await claim(db, connectionId, pending, time);
      if (job) pending.splice(pending.indexOf(job.resource), 1);
      return job;
    },
    handle: async (job, time) => {
      const result = await run(db, job, options, time);
      results.push({ resource: job.resource, ...result });
      return result.ok;
    },
  });
  return {
    available: true,
    active: !results.some(({ issue }) => issue === "RECONNECT_REQUIRED"),
    ...report,
    results,
  };
}
