import "server-only";

import { sql } from "drizzle-orm";
import type { TikTokNotificationKind } from "@/db/schema/enums";
import type { NotificationDatabase } from "@/lib/notifications/repository";

type NotificationExecutor = Pick<NotificationDatabase, "execute">;

export async function tiktokNotificationSchemaAvailable(
  db: NotificationExecutor,
) {
  const rows = await db.execute<{ ready: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('public.transactional_email_outbox')
        AND attname = 'tiktok_connection_id' AND NOT attisdropped
    ) AS ready
  `);
  return rows[0]?.ready === true;
}

export async function enqueueTikTokNotification(
  transaction: NotificationExecutor,
  event: {
    connectionId: string;
    kind: TikTokNotificationKind;
    key: string;
    externalOrderId?: string;
    reference?: string;
    reason?: string;
    deadlineAt?: Date;
  },
): Promise<void> {
  if (!(await tiktokNotificationSchemaAvailable(transaction))) return;
  await transaction.execute(sql`
    SELECT collab_enqueue_tiktok_notification(
      ${event.connectionId}::uuid, ${event.kind}::text, ${event.key}::text,
      ${event.externalOrderId ?? null}::text, ${event.reference ?? null}::text,
      ${event.reason ?? null}::text, ${event.deadlineAt?.toISOString() ?? null}::timestamptz,
      NULL::timestamptz
    )
  `);
}
