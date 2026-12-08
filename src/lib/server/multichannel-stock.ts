import "server-only";

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { database } from "@/lib/server/database";
import type { TikTokShopTarget } from "./tiktok-shop/authorization-settings";

export type StockDatabase = typeof database;
type Transaction = Parameters<Parameters<StockDatabase["transaction"]>[0]>[0];
export type AllocationState =
  | "pending_publish"
  | "live"
  | "pending_drain"
  | "drained"
  | "review"
  | "closed";

export class StockChannelError extends Error {}

type StockCommand = { id: string; variationId: string } & (
  | { kind: "policy"; exclusive: "shared" | "site" }
  | {
      kind: "allocate";
      quantity: number;
      warehouseId: string;
      exclusive: boolean;
    }
  | { kind: "drain"; allocationId: string }
  | { kind: "settle"; allocationId: string; sold: number; evidence: string }
);

type Allocation = {
  allocation_id: string;
  connection_id: string;
  held_quantity: number;
  state: AllocationState;
  warehouse_id: string;
  claim_id: string | null;
  observed_available: string | number | null;
  observed_committed: string | number | null;
  observed_at: string | Date | null;
  divergence: string | null;
};

type Balance = {
  site_available: number;
  site_reserved: string | number;
  tiktok_held: number;
  tiktok_reserved?: string | number;
  tiktok_available?: string | number;
  physical_quantity: string | number;
  exclusive_channel: "site" | "tiktok_shop" | null;
};

export async function readStockChannels(
  db: StockDatabase,
  variationId: string,
  target?: TikTokShopTarget,
) {
  const [[balance], [variation], [allocation], [mapping], movements] =
    await Promise.all([
      db.execute<Balance>(
        sql`SELECT * FROM stock_balances WHERE variation_id = ${variationId}`,
      ),
      db.execute<{ sku: string; name: string; product_id: string }>(sql`
      SELECT v.sku, p.name, p.id AS product_id FROM product_variations v
      JOIN products p ON p.id = v.product_id WHERE v.id = ${variationId}
    `),
      db.execute<Allocation>(
        sql`SELECT * FROM tiktok_stock_allocations WHERE variation_id = ${variationId}`,
      ),
      target
        ? db.execute<{ warehouse: string | null }>(sql`
      SELECT d.settings->>'warehouseId' AS warehouse
      FROM sales_channel_skus s JOIN sales_channel_connections c ON c.id = s.connection_id
      LEFT JOIN tiktok_shop_listing_drafts d ON d.connection_id = c.id AND d.product_id = s.product_id
      WHERE s.variation_id = ${variationId} AND c.channel_code = 'tiktok_shop' AND c.status = 'active'
        AND c.environment = ${target.environment} AND c.external_shop_id = ${target.externalShopId}
    `)
        : Promise.resolve([]),
      db.execute<{
        id: string;
        kind: string;
        site_available_delta: string;
        site_reserved_delta: string;
        tiktok_held_delta: string;
        tiktok_reserved_delta: string | null;
        created_at: string | Date;
        evidence: string | null;
      }>(sql`
        SELECT m.id, m.kind, m.site_available_delta, m.site_reserved_delta,
          m.tiktok_held_delta, to_jsonb(m)->>'tiktok_reserved_delta' AS tiktok_reserved_delta, m.created_at, c.evidence
        FROM stock_movements m LEFT JOIN stock_channel_commands c ON c.id = m.command_id
        WHERE m.variation_id = ${variationId} ORDER BY m.id DESC LIMIT 25
    `),
    ]);
  return { balance, variation, allocation, mapping, movements };
}

async function setExclusive(
  tx: Transaction,
  id: string,
  channel: "shared" | "site" | "tiktok_shop",
) {
  if (channel === "shared") {
    await tx.execute(
      sql`DELETE FROM stock_channel_policies WHERE variation_id = ${id}`,
    );
    return;
  }
  await tx.execute(sql`
    INSERT INTO stock_channel_policies (variation_id, exclusive_channel) VALUES (${id}, ${channel})
    ON CONFLICT (variation_id) DO UPDATE SET exclusive_channel = excluded.exclusive_channel
  `);
}

export async function applyStockChannelCommand(
  db: StockDatabase,
  actorId: string,
  command: StockCommand,
  target?: TikTokShopTarget,
): Promise<"applied" | "duplicate"> {
  const id = command.variationId;
  if (
    command.kind === "allocate" &&
    (!Number.isSafeInteger(command.quantity) ||
      command.quantity < 1 ||
      command.quantity > 999999 ||
      !/^\d{1,160}$/.test(command.warehouseId) ||
      (command.exclusive && command.quantity !== 1))
  )
    throw new StockChannelError(
      "Informe uma quantidade de 1 a 999.999 unidades e um armazém válido.",
    );
  if (
    command.kind === "settle" &&
    (!Number.isSafeInteger(command.sold) ||
      command.sold < 0 ||
      command.evidence.trim().length < 5 ||
      command.evidence.length > 200)
  )
    throw new StockChannelError(
      "Informe as unidades vendidas e a referência da conferência no Seller Center.",
    );

  const hash = createHash("sha256")
    .update(JSON.stringify({ actorId, command, target }))
    .digest("hex");
  return db.transaction(async (tx) => {
    // Checkout and stock adjustment already acquire this SKU row lock.
    const [sku] = await tx.execute<{ is_active: boolean }>(sql`
      SELECT is_active FROM product_variations WHERE id = ${id} FOR NO KEY UPDATE
    `);
    if (!sku) throw new StockChannelError("SKU não encontrado.");
    const [record] = await tx.execute(sql`
      INSERT INTO stock_channel_commands (id, variation_id, actor_id, kind, request_sha256, evidence)
      VALUES (${command.id}, ${id}, ${actorId}, ${command.kind}, ${hash}, ${command.kind === "settle" ? command.evidence.trim() : null})
      ON CONFLICT (id) DO NOTHING RETURNING id
    `);
    if (!record) {
      const [previous] = await tx.execute<{ request_sha256: string }>(sql`
        SELECT request_sha256 FROM stock_channel_commands WHERE id = ${command.id}
      `);
      if (previous?.request_sha256 === hash) return "duplicate";
      throw new StockChannelError(
        "A operação já foi usada com outros dados. Atualize a página.",
      );
    }
    await tx.execute(
      sql`SELECT set_config('collab.stock_command_id', ${command.id}, true)`,
    );
    const [allocation] = await tx.execute<Allocation>(sql`
      SELECT * FROM tiktok_stock_allocations WHERE variation_id = ${id} FOR UPDATE
    `);
    const [balance] = await tx.execute<Balance>(
      sql`SELECT * FROM stock_balances WHERE variation_id = ${id}`,
    );
    const held = allocation?.held_quantity ?? 0;
    if (command.kind === "policy") {
      if (
        held > 0 &&
        (balance.exclusive_channel === "tiktok_shop" ||
          command.exclusive === "site")
      ) {
        throw new StockChannelError(
          "Encerre a alocação TikTok antes de mudar a exclusividade.",
        );
      }
      if (
        command.exclusive === "site" &&
        Number(balance.physical_quantity) > 1
      ) {
        throw new StockChannelError(
          "A exclusividade de peça única exige saldo físico de até uma unidade.",
        );
      }
      await setExclusive(tx, id, command.exclusive);
      return "applied";
    }
    if (command.kind === "allocate") {
      if (!target || !sku.is_active || held > 0) {
        throw new StockChannelError(
          "Use um SKU ativo e encerre a alocação anterior antes de alocar novamente.",
        );
      }
      const [mapping] = await tx.execute<{ id: string }>(sql`
        SELECT c.id FROM sales_channel_connections c JOIN sales_channel_skus s ON s.connection_id = c.id
        WHERE s.variation_id = ${id} AND c.channel_code = 'tiktok_shop' AND c.status = 'active'
          AND c.environment = ${target.environment} AND c.external_shop_id = ${target.externalShopId}
      `);
      if (!mapping)
        throw new StockChannelError(
          "Vincule este SKU à loja TikTok Shop conectada.",
        );
      if (
        command.exclusive &&
        (Number(balance.physical_quantity) !== 1 ||
          Number(balance.site_reserved) !== 0)
      ) {
        throw new StockChannelError(
          "A exclusividade TikTok exige uma peça livre de reservas no site.",
        );
      }
      if (!command.exclusive && balance.exclusive_channel) {
        throw new StockChannelError(
          "Revise a exclusividade do SKU antes de dividir o estoque.",
        );
      }
      const [debited] = await tx.execute(sql`
        UPDATE product_variations SET available_quantity = available_quantity - ${command.quantity}
        WHERE id = ${id} AND available_quantity >= ${command.quantity} RETURNING id
      `);
      if (!debited)
        throw new StockChannelError(
          "Saldo livre insuficiente para a alocação.",
        );
      if (command.exclusive) await setExclusive(tx, id, "tiktok_shop");
      await tx.execute(sql`
        INSERT INTO tiktok_stock_allocations (variation_id, allocation_id, connection_id, warehouse_id, held_quantity, state)
        VALUES (${id}, ${command.id}, ${mapping.id}, ${command.warehouseId}, ${command.quantity}, 'pending_publish')
        ON CONFLICT (variation_id) DO UPDATE SET allocation_id = excluded.allocation_id, connection_id = excluded.connection_id,
          warehouse_id = excluded.warehouse_id, held_quantity = excluded.held_quantity, state = excluded.state,
          next_attempt_at = now(), attempts = 0, observed_available = NULL, observed_committed = NULL,
          observed_at = NULL, divergence = NULL
      `);
      return "applied";
    }
    if (!allocation || allocation.allocation_id !== command.allocationId) {
      throw new StockChannelError(
        "A alocação mudou. Atualize a página antes de continuar.",
      );
    }
    if (held === 0 || allocation.claim_id) {
      throw new StockChannelError(
        "A alocação está encerrada ou existe uma sincronização em andamento.",
      );
    }
    if (command.kind === "drain") {
      await tx.execute(sql`
        UPDATE tiktok_stock_allocations SET state = 'pending_drain', attempts = 0, next_attempt_at = now()
        WHERE variation_id = ${id}
      `);
      return "applied";
    }
    const [canSettle] = await tx.execute(sql`
      SELECT a.variation_id FROM tiktok_stock_allocations a WHERE a.variation_id = ${id}
        AND a.state = 'drained' AND a.divergence IS NULL AND a.observed_available = 0 AND a.observed_committed = 0
        AND a.observed_at >= clock_timestamp() - interval '2 minutes'
        AND NOT EXISTS (
          SELECT 1 FROM stock_reservations r JOIN orders o ON o.id = r.order_id
          WHERE r.variation_id = a.variation_id AND r.status = 'active' AND o.customer_user_id IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM sales_channel_sync_state s WHERE s.connection_id = a.connection_id
          AND s.resource = 'inventory' AND s.reconcile_requested_at > a.observed_at
        )
    `);
    if (!canSettle || command.sold > held) {
      throw new StockChannelError(
        "Confirme o TikTok zerado e sem reservas no worker antes de fechar a alocação.",
      );
    }
    await tx.execute(
      sql`UPDATE tiktok_stock_allocations SET held_quantity = 0, state = 'closed' WHERE variation_id = ${id}`,
    );
    if (balance.exclusive_channel === "tiktok_shop")
      await setExclusive(tx, id, "site");
    const remainder = held - command.sold;
    if (remainder > 0) {
      await tx.execute(sql`
        UPDATE product_variations SET available_quantity = available_quantity + ${remainder} WHERE id = ${id}
      `);
    }
    return "applied";
  });
}
