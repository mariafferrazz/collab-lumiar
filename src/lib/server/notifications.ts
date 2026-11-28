import "server-only";

import { Resend } from "resend";

import { processTransactionalEmailQueue } from "@/lib/notifications/processor";
import {
  createTransactionalEmailQueue,
  listOrderNotificationStates,
  notificationsSchemaAvailable,
  reconcileMissingTransactionalEmails,
} from "@/lib/notifications/repository";
import { createResendTransactionalEmailTransport } from "@/lib/notifications/transport";
import { readResendEmailConfiguration } from "@/lib/server/auth-settings";
import { database } from "@/lib/server/database";

export const transactionalNotificationService = {
  async orderStates(orderId: string) {
    if (!(await notificationsSchemaAvailable(database))) {
      return { available: false as const, notifications: [] };
    }
    return {
      available: true as const,
      notifications: await listOrderNotificationStates(database, orderId),
    };
  },
  async processPending(limit = 10) {
    if (!(await notificationsSchemaAvailable(database))) {
      return { available: false as const, configured: false as const };
    }
    let configuration: ReturnType<typeof readResendEmailConfiguration>;
    try {
      configuration = readResendEmailConfiguration();
    } catch {
      return { available: true as const, configured: false as const };
    }
    const recovered = await reconcileMissingTransactionalEmails(database);
    const transport = createResendTransactionalEmailTransport({
      configuration,
      client: new Resend(configuration.apiKey),
    });
    return {
      available: true as const,
      configured: true as const,
      recovered,
      ...(await processTransactionalEmailQueue({
        queue: createTransactionalEmailQueue(
          database,
          configuration.trustedOrigin,
        ),
        transport,
        limit,
      })),
    };
  },
};
