import "server-only";

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  drainPersistentQueue,
  MAX_QUEUE_ATTEMPTS,
  nextQueueAttemptAt,
} from "@/lib/queues/processor";
import type {
  AllocationState,
  StockDatabase,
} from "@/lib/server/multichannel-stock";
import type { createTikTokShopClient } from "./client";

type Access = {
  connectionId: string;
  accessToken: string;
  shopCipher: string;
  provider: ReturnType<typeof createTikTokShopClient>;
};
type Job = {
  variation_id: string;
  claim_id: string;
  warehouse_id: string;
  held_quantity: number;
  external_product_id: string;
  external_sku_id: string;
  state: AllocationState;
  attempts: number;
  divergence: string | null;
};
type Observation = { available: number; committed: number; other: number };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(value: unknown) {
  if (!Array.isArray(value) || !value.every(record))
    throw new Error("Invalid TikTok Shop inventory.");
  const result: Record<string, unknown>[] = value;
  return result;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid TikTok Shop stock count.");
  }
  return value;
}

async function observe(access: Access, job: Job): Promise<Observation> {
  const { data } = await access.provider.request("searchInventory", {
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher },
    body: { sku_ids: [job.external_sku_id] },
  });
  const matches = rows(record(data) ? data.inventory : undefined).filter(
    (item) => item.product_id === job.external_product_id,
  );
  const [product] = matches;
  if (matches.length !== 1) throw new Error("TikTok Shop product unavailable.");
  const skuMatches = rows(product.skus).filter(
    (sku) => sku.id === job.external_sku_id,
  );
  const [sku] = skuMatches;
  if (skuMatches.length !== 1) throw new Error("TikTok Shop SKU unavailable.");
  const available = count(sku.total_available_quantity);
  const committed = count(sku.total_committed_quantity);
  const seen = new Set<string>();
  let sumAvailable = 0;
  let sumCommitted = 0;
  let other = 0;
  for (const warehouse of rows(sku.warehouse_inventory)) {
    if (
      typeof warehouse.warehouse_id !== "string" ||
      seen.has(warehouse.warehouse_id)
    ) {
      throw new Error("Invalid TikTok Shop warehouses.");
    }
    seen.add(warehouse.warehouse_id);
    const free = count(warehouse.available_quantity);
    const reserved = count(warehouse.committed_quantity);
    sumAvailable += free;
    sumCommitted += reserved;
    if (warehouse.warehouse_id !== job.warehouse_id) other += free + reserved;
  }
  if (sumAvailable !== available || sumCommitted !== committed)
    throw new Error("Inconsistent TikTok Shop inventory.");
  return { available, committed, other };
}

async function checkWarehouse(access: Access, warehouseId: string) {
  const { data } = await access.provider.request("getWarehouses", {
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher },
  });
  return rows(record(data) ? data.warehouses : undefined).some(
    (warehouse) =>
      warehouse.id === warehouseId &&
      warehouse.type === "SALES_WAREHOUSE" &&
      warehouse.sub_type === "DOMESTIC_WAREHOUSE" &&
      warehouse.effect_status === "ENABLED",
  );
}

async function writeQuantity(access: Access, job: Job, quantity: number) {
  const { data } = await access.provider.request("updateInventory", {
    accessToken: access.accessToken,
    query: { shop_cipher: access.shopCipher },
    params: { product_id: job.external_product_id },
    body: {
      sku_warehouse_stock_update_mode: "INCREMENTAL",
      skus: [
        {
          id: job.external_sku_id,
          inventory: [{ warehouse_id: job.warehouse_id, quantity }],
        },
      ],
    },
  });
  if (
    !record(data) ||
    (data.errors !== undefined && rows(data.errors).length > 0)
  ) {
    throw new Error("TikTok Shop did not confirm the inventory update.");
  }
}

const owner = (job: Job) =>
  sql`variation_id = ${job.variation_id} AND claim_id = ${job.claim_id}`;

async function claim(
  db: StockDatabase,
  connectionId: string,
  now: Date,
): Promise<Job | null> {
  const [job] = await db.execute<Job>(sql`
    WITH candidate AS (
      SELECT a.variation_id FROM tiktok_stock_allocations a
      WHERE a.connection_id = ${connectionId} AND a.state <> 'closed' AND a.claim_id IS NULL
        AND (a.next_attempt_at <= ${now.toISOString()} OR (
          a.state IN ('live', 'review', 'drained') AND EXISTS (
            SELECT 1 FROM sales_channel_sync_state s WHERE s.connection_id = a.connection_id
            AND s.resource = 'inventory' AND s.reconcile_requested_at > COALESCE(a.observed_at, a.next_attempt_at)
            AND a.attempts = 0
          )
        ))
      ORDER BY a.next_attempt_at, a.variation_id
      FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE tiktok_stock_allocations a
    SET claim_id = ${randomUUID()}, claimed_at = clock_timestamp(), attempts = a.attempts + 1
    FROM candidate, sales_channel_skus s, sales_channel_products p
    WHERE a.variation_id = candidate.variation_id
      AND s.connection_id = a.connection_id AND s.variation_id = a.variation_id
      AND p.connection_id = s.connection_id AND p.product_id = s.product_id
    RETURNING a.variation_id, a.claim_id, a.warehouse_id, a.held_quantity, a.state, a.attempts,
      a.divergence, s.external_sku_id, p.external_product_id
  `);
  return job ?? null;
}

async function recover(db: StockDatabase, connectionId: string, now: Date) {
  const rows = await db.execute(sql`
    UPDATE tiktok_stock_allocations SET claim_id = NULL, claimed_at = NULL,
      state = CASE WHEN positive_write_started OR attempts >= ${MAX_QUEUE_ATTEMPTS} THEN 'review' ELSE state END,
      divergence = CASE WHEN positive_write_started THEN 'UNCERTAIN_PUBLISH'
        WHEN attempts >= ${MAX_QUEUE_ATTEMPTS} THEN 'SYNC_FAILED' ELSE divergence END,
      positive_write_started = false, next_attempt_at = ${now.toISOString()}
    WHERE connection_id = ${connectionId} AND claimed_at < ${new Date(now.getTime() - 5 * 60_000).toISOString()}
    RETURNING variation_id
  `);
  return rows.length;
}

async function finish(
  db: StockDatabase,
  job: Job,
  state: AllocationState,
  seen: Observation,
  issue: string | null,
  pollEveryMinutes: number,
) {
  await db.execute(sql`
    UPDATE tiktok_stock_allocations
    SET state = ${state}, claim_id = NULL, claimed_at = NULL, positive_write_started = false, attempts = 0,
      observed_available = ${seen.available}, observed_committed = ${seen.committed},
      observed_at = claimed_at, divergence = ${issue},
      next_attempt_at = clock_timestamp() + make_interval(mins => ${pollEveryMinutes}::int)
    WHERE ${owner(job)}
  `);
}

function liveOutcome(
  job: Job,
  seen: Observation,
): [AllocationState, string | null] {
  if (seen.other > 0) return ["review", "OTHER_WAREHOUSE"];
  if (seen.available + seen.committed > job.held_quantity)
    return ["review", "EXCEEDS_ALLOCATION"];
  if (seen.available + seen.committed < job.held_quantity)
    return ["live", "SALE_OR_EXTERNAL_CHANGE"];
  return ["live", null];
}

function drainOutcome(seen: Observation): [AllocationState, string | null] {
  if (seen.available > 0)
    return ["review", seen.other > 0 ? "OTHER_WAREHOUSE" : "REMOTE_REOPENED"];
  return ["drained", seen.committed > 0 ? "REMOTE_COMMITMENTS" : null];
}

async function handle(
  db: StockDatabase,
  access: Access,
  job: Job,
  now: Date,
  pollEveryMinutes: number,
) {
  let positiveStarted = false;
  try {
    let seen = await observe(access, job);
    switch (job.state) {
      case "pending_publish": {
        if (seen.available || seen.committed) {
          await finish(
            db,
            job,
            "review",
            seen,
            "PREEXISTING_REMOTE_STOCK",
            pollEveryMinutes,
          );
          return true;
        }
        if (!(await checkWarehouse(access, job.warehouse_id))) {
          await finish(
            db,
            job,
            "review",
            seen,
            "WAREHOUSE_UNAVAILABLE",
            pollEveryMinutes,
          );
          return true;
        }
        const [marked] = await db.execute(sql`
          UPDATE tiktok_stock_allocations a SET positive_write_started = true WHERE ${owner(job)}
            AND EXISTS (SELECT 1 FROM sales_channel_connections c WHERE c.id = a.connection_id AND c.status = 'active')
            AND EXISTS (SELECT 1 FROM product_variations v WHERE v.id = a.variation_id AND v.is_active)
          RETURNING a.variation_id
        `);
        if (!marked)
          throw new Error("TikTok Shop stock publication unavailable.");
        positiveStarted = true;
        await writeQuantity(access, job, job.held_quantity);
        seen = await observe(access, job);
        const [state, issue] = liveOutcome(job, seen);
        await finish(db, job, state, seen, issue, pollEveryMinutes);
        break;
      }
      case "pending_drain":
        if (seen.available > 0) {
          if (!(await checkWarehouse(access, job.warehouse_id))) {
            await finish(
              db,
              job,
              "review",
              seen,
              "WAREHOUSE_UNAVAILABLE",
              pollEveryMinutes,
            );
            return true;
          }
          await writeQuantity(access, job, 0);
          seen = await observe(access, job);
        }
        {
          const [state, issue] = drainOutcome(seen);
          await finish(db, job, state, seen, issue, pollEveryMinutes);
        }
        break;
      case "live": {
        const [state, issue] = liveOutcome(job, seen);
        await finish(db, job, state, seen, issue, pollEveryMinutes);
        break;
      }
      case "drained": {
        const [state, issue] = drainOutcome(seen);
        await finish(db, job, state, seen, issue, pollEveryMinutes);
        break;
      }
      default:
        await finish(
          db,
          job,
          "review",
          seen,
          job.divergence ?? "REVIEW_REQUIRED",
          pollEveryMinutes,
        );
    }
    return true;
  } catch {
    const needsReview = positiveStarted || job.attempts >= MAX_QUEUE_ATTEMPTS;
    await db.execute(sql`
      UPDATE tiktok_stock_allocations SET state = ${needsReview ? "review" : job.state},
        claim_id = NULL, claimed_at = NULL, positive_write_started = false,
        divergence = ${positiveStarted ? "UNCERTAIN_PUBLISH" : "SYNC_FAILED"},
        next_attempt_at = ${nextQueueAttemptAt(job.attempts, now).toISOString()}
      WHERE ${owner(job)}
    `);
    return false;
  }
}

export function processTikTokStock(
  db: StockDatabase,
  access: Access,
  options: { now?: Date; limit?: number; pollEveryMinutes?: number } = {},
) {
  return drainPersistentQueue({
    ...options,
    reconcileStale: (now) => recover(db, access.connectionId, now),
    claim: (now) => claim(db, access.connectionId, now),
    handle: (job, now) =>
      handle(db, access, job, now, options.pollEveryMinutes ?? 1),
  });
}
