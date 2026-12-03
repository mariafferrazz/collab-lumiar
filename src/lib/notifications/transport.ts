import type { CreateEmailOptions } from "resend";

import type {
  ResendEmailClient,
  ResendEmailConfiguration,
} from "@/lib/auth/resend-email";
import type { TransactionalEmailMessage } from "@/lib/notifications/types";

export type TransactionalEmailFailureKind =
  | "temporary"
  | "permanent"
  | "ambiguous";

export class TransactionalEmailTransportError extends Error {
  constructor(
    public readonly kind: TransactionalEmailFailureKind,
    public readonly code: string,
  ) {
    super("O provedor de e-mail não confirmou a solicitação.");
    this.name = "TransactionalEmailTransportError";
  }
}

export interface TransactionalEmailTransport {
  send(
    message: TransactionalEmailMessage,
    notificationId: string,
  ): Promise<{
    providerMessageId: string;
  }>;
}

function errorStatus(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of ["statusCode", "status"] as const) {
    if (typeof record[key] === "number") return record[key];
  }
  return null;
}

function providerMessageId(value: unknown): string | null {
  if (
    value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    /^[A-Za-z0-9_-]{1,160}$/u.test(value.id)
  ) {
    return value.id;
  }
  return null;
}

export function createResendTransactionalEmailTransport(options: {
  configuration: ResendEmailConfiguration;
  client: {
    emails: {
      send(
        message: CreateEmailOptions,
        options: { idempotencyKey: string },
      ): ReturnType<ResendEmailClient["emails"]["send"]>;
    };
  };
}): TransactionalEmailTransport {
  return {
    async send(message, notificationId) {
      let response: Awaited<ReturnType<ResendEmailClient["emails"]["send"]>>;
      try {
        response = await options.client.emails.send(
          {
            from: options.configuration.from,
            to: message.to,
            ...(message.replyTo ? { replyTo: message.replyTo } : {}),
            subject: message.subject,
            html: message.html,
            text: message.text,
          },
          { idempotencyKey: `collab-transactional/${notificationId}` },
        );
      } catch {
        throw new TransactionalEmailTransportError(
          "ambiguous",
          "PROVIDER_RESPONSE_AMBIGUOUS",
        );
      }

      if (response.error) {
        const status = errorStatus(response.error);
        if (status === 429) {
          throw new TransactionalEmailTransportError(
            "temporary",
            "PROVIDER_TEMPORARY_FAILURE",
          );
        }
        if (status === null || status === 409 || status >= 500) {
          throw new TransactionalEmailTransportError(
            "ambiguous",
            "PROVIDER_RESPONSE_AMBIGUOUS",
          );
        }
        throw new TransactionalEmailTransportError(
          "permanent",
          "PROVIDER_REJECTED_REQUEST",
        );
      }
      const id = providerMessageId(response.data);
      if (!id) {
        throw new TransactionalEmailTransportError(
          "ambiguous",
          "PROVIDER_RESPONSE_AMBIGUOUS",
        );
      }
      return { providerMessageId: id };
    },
  };
}
