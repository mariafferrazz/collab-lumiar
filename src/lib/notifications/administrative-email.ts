import type { TransactionalEmailKind } from "@/db/schema/enums";
import {
  type ResendEmailConfiguration,
  resolveResendEmailConfiguration,
} from "@/lib/auth/resend-email";

export const ADMINISTRATIVE_NOTIFICATION_KINDS = [
  "order_awaiting_payment",
  "payment_confirmed",
] as const satisfies readonly TransactionalEmailKind[];

export interface AdministrativeEmailConfiguration
  extends ResendEmailConfiguration {
  recipients: readonly [string, string];
  replyTo: string;
}

interface AdministrativeEmailInput {
  enabled?: string;
  from?: string;
  apiKey?: string;
  baseURL?: string;
  replyTo?: string;
  recipientOne?: string;
  recipientTwo?: string;
}

function readAddress(value: string | undefined): string | null {
  const address = value?.trim().toLowerCase();
  return address &&
    address.length <= 320 &&
    /^[^\s@<>,";]+@[^\s@<>,";]+\.[^\s@<>,";]+$/u.test(address)
    ? address
    : null;
}

export function resolveAdministrativeEmailConfiguration(
  input: AdministrativeEmailInput,
): AdministrativeEmailConfiguration | null {
  if (input.enabled?.trim() !== "true") return null;
  const replyTo = readAddress(input.replyTo);
  const first = readAddress(input.recipientOne);
  const second = readAddress(input.recipientTwo);
  if (!replyTo || !first || !second || first === second) return null;

  try {
    const configuration = resolveResendEmailConfiguration({
      provider: "resend",
      from: input.from,
      apiKey: input.apiKey,
      baseURL: input.baseURL,
      nodeEnvironment: "production",
    });
    if (
      /@(?:gmail\.com|googlemail\.com|resend\.dev)\s*>?$/iu.test(
        configuration.from,
      )
    )
      return null;
    return { ...configuration, recipients: [first, second], replyTo };
  } catch {
    return null;
  }
}
