import "server-only";

import { Resend } from "resend";

import {
  TIKTOK_NOTIFICATION_KINDS,
  WHATSAPP_PAYMENT_NOTIFICATION_KINDS,
} from "@/db/schema/enums";
import { ADMINISTRATIVE_NOTIFICATION_KINDS } from "@/lib/notifications/administrative-email";
import { processTransactionalEmailQueue } from "@/lib/notifications/processor";
import {
  createTransactionalEmailQueue,
  listOrderNotificationStates,
  notificationsSchemaAvailable,
  reconcileMissingTransactionalEmails,
  reconcileMissingWhatsAppNotifications,
  whatsAppNotificationsSchemaAvailable,
} from "@/lib/notifications/repository";
import {
  buildAdministrativeEmail,
  buildTikTokAdministrativeEmail,
} from "@/lib/notifications/templates";
import { tiktokNotificationSchemaAvailable } from "@/lib/notifications/tiktok";
import { createResendTransactionalEmailTransport } from "@/lib/notifications/transport";
import { createWhatsAppPaymentSender } from "@/lib/notifications/whatsapp";
import {
  readAdministrativeEmailConfiguration,
  readAdministrativeWhatsAppConfiguration,
} from "@/lib/server/administrative-notification-settings";
import { database } from "@/lib/server/database";
import { isTikTokShopAuthorizationEnabled } from "@/lib/server/tiktok-shop/authorization-settings";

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
    const configuration = readAdministrativeEmailConfiguration();
    const whatsApp = readAdministrativeWhatsAppConfiguration();
    if (!configuration && !whatsApp) {
      return { available: true as const, configured: false as const };
    }
    if (!(await notificationsSchemaAvailable(database))) {
      return { available: false as const, configured: false as const };
    }
    const result = { available: true as const, configured: true as const };
    const tiktokKinds =
      configuration &&
      isTikTokShopAuthorizationEnabled() &&
      (await tiktokNotificationSchemaAvailable(database))
        ? TIKTOK_NOTIFICATION_KINDS
        : [];
    const emailResult = configuration && {
      recovered: await reconcileMissingTransactionalEmails(
        database,
        ADMINISTRATIVE_NOTIFICATION_KINDS,
      ),
      ...(await processTransactionalEmailQueue({
        queue: createTransactionalEmailQueue(
          database,
          configuration.trustedOrigin,
          [...ADMINISTRATIVE_NOTIFICATION_KINDS, ...tiktokKinds],
          true,
        ),
        prepareMessage: (job) =>
          "channel" in job
            ? buildTikTokAdministrativeEmail(job, configuration)
            : buildAdministrativeEmail(job, configuration),
        transport: createResendTransactionalEmailTransport({
          configuration,
          client: new Resend(configuration.apiKey),
        }),
        limit,
      })),
    };
    if (!whatsApp) return { ...result, ...emailResult };

    if (!(await whatsAppNotificationsSchemaAvailable(database))) {
      return {
        ...result,
        ...emailResult,
        whatsApp: { available: false as const },
      };
    }
    if (!configuration) {
      await reconcileMissingTransactionalEmails(database, [
        "payment_confirmed",
      ]);
    }
    const recovered = await reconcileMissingWhatsAppNotifications(database);
    const deliveries = [];
    for (const recipient of [0, 1] as const) {
      deliveries.push(
        await processTransactionalEmailQueue({
          queue: createTransactionalEmailQueue(
            database,
            whatsApp.trustedOrigin,
            [WHATSAPP_PAYMENT_NOTIFICATION_KINDS[recipient]],
          ),
          sendJob: createWhatsAppPaymentSender(whatsApp, recipient),
          limit,
        }),
      );
    }
    return {
      ...result,
      ...emailResult,
      whatsApp: { available: true as const, recovered, deliveries },
    };
  },
};
