import "server-only";

import { resolveAdministrativeEmailConfiguration } from "@/lib/notifications/administrative-email";
import { resolveAdministrativeWhatsAppConfiguration } from "@/lib/notifications/whatsapp";
import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";

export function readAdministrativeEmailConfiguration() {
  return resolveAdministrativeEmailConfiguration({
    enabled: getOptionalServerEnvironmentVariable(
      "ADMIN_NOTIFICATIONS_ENABLED",
    ),
    from: getOptionalServerEnvironmentVariable("ADMIN_NOTIFICATIONS_FROM"),
    apiKey: getOptionalServerEnvironmentVariable("RESEND_API_KEY"),
    baseURL: getOptionalServerEnvironmentVariable("BETTER_AUTH_URL"),
    replyTo: getOptionalServerEnvironmentVariable(
      "ADMIN_NOTIFICATIONS_REPLY_TO",
    ),
    recipientOne: getOptionalServerEnvironmentVariable(
      "ADMIN_NOTIFICATIONS_RECIPIENT_1",
    ),
    recipientTwo: getOptionalServerEnvironmentVariable(
      "ADMIN_NOTIFICATIONS_RECIPIENT_2",
    ),
  });
}

export function readAdministrativeWhatsAppConfiguration() {
  return resolveAdministrativeWhatsAppConfiguration({
    enabled: getOptionalServerEnvironmentVariable("ADMIN_WHATSAPP_ENABLED"),
    accessToken: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_ACCESS_TOKEN",
    ),
    phoneNumberId: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_PHONE_NUMBER_ID",
    ),
    apiVersion: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_API_VERSION",
    ),
    templateName: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_TEMPLATE_NAME",
    ),
    templateLanguage: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_TEMPLATE_LANGUAGE",
    ),
    recipientOne: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_RECIPIENT_1",
    ),
    recipientTwo: getOptionalServerEnvironmentVariable(
      "ADMIN_WHATSAPP_RECIPIENT_2",
    ),
    baseURL: getOptionalServerEnvironmentVariable("BETTER_AUTH_URL"),
  });
}
