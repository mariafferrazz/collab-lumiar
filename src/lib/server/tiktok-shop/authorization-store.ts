import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, getTableColumns, gt, lte, sql } from "drizzle-orm";

import { salesChannelConnections as connections } from "@/db/schema/sales-channels";
import {
  tiktokShopAuthorizations as authorizations,
  tiktokShopAuthorizationStates as states,
} from "@/db/schema/tiktok-shop";
import type { database } from "@/lib/server/database";
import type { TikTokShopTarget } from "./authorization-settings";

type Operation = "authorize" | "verify" | "refresh";
type ConnectionStatus = "active" | "disabled" | "revoked";
type AuthorizationRow = typeof authorizations.$inferSelect;

export interface SavedAuthorization {
  sealedCredentials: string;
  shopName: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
}

type Claim = {
  outcome: "claimed";
  operation: Operation;
  operationId: string;
  connectionId: string;
  saved: SavedAuthorization | undefined;
};

type ClaimResult = Claim | { outcome: "busy" | "disconnected" | "reconnect" };

const targetConnection = (target: TikTokShopTarget) =>
  and(
    eq(connections.channelCode, "tiktok_shop"),
    eq(connections.environment, target.environment),
    eq(connections.externalShopId, target.externalShopId),
  );

const openClaim = (claim: Claim) =>
  and(
    eq(authorizations.connectionId, claim.connectionId),
    eq(authorizations.operationId, claim.operationId),
    gt(authorizations.operationUntil, sql`clock_timestamp()`),
  );

function credentialsFrom(
  row: AuthorizationRow,
): SavedAuthorization | undefined {
  const { sealedCredentials, shopName, accessExpiresAt, refreshExpiresAt } =
    row;
  if (sealedCredentials && shopName && accessExpiresAt && refreshExpiresAt) {
    return { sealedCredentials, shopName, accessExpiresAt, refreshExpiresAt };
  }
}

const clearOperation = {
  operationId: null,
  operationUntil: null,
  operationKind: null,
};

export function createTikTokShopAuthorizationStore(db: typeof database) {
  return {
    async saveState(
      target: TikTokShopTarget,
      sessionId: string,
      stateHash: string,
    ) {
      await db.transaction(async (tx) => {
        await tx.delete(states).where(lte(states.expiresAt, sql`now()`));
        await tx.insert(states).values({
          ...target,
          stateHash,
          sessionId,
          expiresAt: sql`now() + interval '10 minutes'`,
        });
      });
    },

    async consumeState(
      target: TikTokShopTarget,
      sessionId: string,
      stateHash: string,
    ) {
      const [consumed] = await db
        .delete(states)
        .where(
          and(
            eq(states.stateHash, stateHash),
            eq(states.sessionId, sessionId),
            eq(states.environment, target.environment),
            eq(states.externalShopId, target.externalShopId),
            gt(states.expiresAt, sql`now()`),
          ),
        )
        .returning({ stateHash: states.stateHash });
      return Boolean(consumed);
    },

    async readStatus(target: TikTokShopTarget) {
      const [status] = await db
        .select({
          status: connections.status,
          shopName: authorizations.shopName,
          accessExpiresAt: authorizations.accessExpiresAt,
          refreshExpiresAt: authorizations.refreshExpiresAt,
          checkedAt: authorizations.checkedAt,
          operationUntil: authorizations.operationUntil,
          operationKind: authorizations.operationKind,
        })
        .from(connections)
        .leftJoin(
          authorizations,
          eq(authorizations.connectionId, connections.id),
        )
        .where(targetConnection(target));
      return status;
    },

    async claim(
      target: TikTokShopTarget,
      action: "authorize" | "check",
    ): Promise<ClaimResult> {
      return db.transaction(async (tx) => {
        if (action === "authorize") {
          await tx
            .insert(connections)
            .values({
              channelCode: "tiktok_shop",
              ...target,
            })
            .onConflictDoNothing({
              target: [
                connections.channelCode,
                connections.environment,
                connections.externalShopId,
              ],
            });
        }
        // Every writer locks the connection first, including settlement.
        const [connection] = await tx
          .select({
            id: connections.id,
            status: connections.status,
          })
          .from(connections)
          .where(targetConnection(target))
          .for("update");
        if (!connection) return { outcome: "disconnected" };
        const connectionId = connection.id;
        await tx
          .insert(authorizations)
          .values({ connectionId })
          .onConflictDoNothing();
        const [row] = await tx
          .select({
            ...getTableColumns(authorizations),
            nowMs: sql<number>`extract(epoch from clock_timestamp())::double precision * 1000`,
          })
          .from(authorizations)
          .where(eq(authorizations.connectionId, connectionId));
        if (!row)
          throw new Error("Estado da autorização TikTok Shop indisponível.");

        const now = row.nowMs;
        const saved = credentialsFrom(row);
        if (row.operationUntil && row.operationUntil.getTime() > now) {
          return { outcome: "busy" };
        }
        const expiredWrite =
          row.operationKind === "refresh" || row.operationKind === "authorize";
        const expiredRefresh =
          connection.status === "active" &&
          saved &&
          saved.refreshExpiresAt.getTime() <= now;
        if (expiredWrite || expiredRefresh) {
          await tx
            .update(connections)
            .set({ status: "disabled" })
            .where(eq(connections.id, connectionId));
          await tx
            .update(authorizations)
            .set(clearOperation)
            .where(eq(authorizations.connectionId, connectionId));
          if (action === "check") return { outcome: "reconnect" };
        }
        if (action === "check") {
          if (connection.status === "revoked") return { outcome: "reconnect" };
          if (!saved) return { outcome: "disconnected" };
          if (connection.status !== "active") return { outcome: "reconnect" };
        }

        const operation =
          action === "authorize"
            ? action
            : saved && saved.accessExpiresAt.getTime() <= now + 60_000
              ? "refresh"
              : "verify";
        const operationId = randomUUID();
        await tx
          .update(authorizations)
          .set({
            operationId,
            operationKind: operation,
            operationUntil: sql`clock_timestamp() + interval '3 minutes'`,
          })
          .where(eq(authorizations.connectionId, connectionId));
        return {
          outcome: "claimed",
          operation,
          operationId,
          connectionId,
          saved,
        };
      });
    },

    async promoteRefresh(claim: Claim) {
      return db.transaction(async (tx) => {
        await tx
          .select({ id: connections.id })
          .from(connections)
          .where(eq(connections.id, claim.connectionId))
          .for("update");
        const [updated] = await tx
          .update(authorizations)
          .set({ operationKind: "refresh" })
          .where(openClaim(claim))
          .returning({ id: authorizations.connectionId });
        return Boolean(updated);
      });
    },

    async settle(
      claim: Claim,
      options: {
        status?: ConnectionStatus;
        saved?: SavedAuthorization;
        verified?: boolean;
      } = {},
    ) {
      return db.transaction(async (tx) => {
        await tx
          .select({ id: connections.id })
          .from(connections)
          .where(eq(connections.id, claim.connectionId))
          .for("update");
        const [updated] = await tx
          .update(authorizations)
          .set({
            ...clearOperation,
            ...options.saved,
            checkedAt: options.verified ? sql`now()` : undefined,
            authorizedAt:
              options.verified && claim.operation === "authorize"
                ? sql`clock_timestamp()`
                : undefined,
          })
          .where(openClaim(claim))
          .returning({ id: authorizations.connectionId });
        if (updated && options.status) {
          await tx
            .update(connections)
            .set({ status: options.status })
            .where(eq(connections.id, claim.connectionId));
        }
        return Boolean(updated);
      });
    },
  };
}

export type TikTokShopAuthorizationStore = ReturnType<
  typeof createTikTokShopAuthorizationStore
>;
