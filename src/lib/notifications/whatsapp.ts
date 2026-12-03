import { normalizeAuthOrigin } from "@/lib/auth/auth-url";
import { administrativeOrderDetails } from "@/lib/notifications/templates";
import { TransactionalEmailTransportError } from "@/lib/notifications/transport";
import type { TransactionalEmailJob } from "@/lib/notifications/types";

interface WhatsAppInput {
  enabled?: string;
  accessToken?: string;
  phoneNumberId?: string;
  apiVersion?: string;
  templateName?: string;
  templateLanguage?: string;
  recipientOne?: string;
  recipientTwo?: string;
  baseURL?: string;
}

export interface AdministrativeWhatsAppConfiguration {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  templateName: string;
  templateLanguage: string;
  recipients: readonly [string, string];
  trustedOrigin: string;
}

function readPhone(value: string | undefined) {
  const digits = value?.trim().replace(/^\+/u, "");
  return digits && /^[1-9]\d{6,14}$/u.test(digits) ? digits : null;
}

export function resolveAdministrativeWhatsAppConfiguration(
  input: WhatsAppInput,
): AdministrativeWhatsAppConfiguration | null {
  if (input.enabled?.trim() !== "true") return null;

  const accessToken = input.accessToken?.trim();
  const phoneNumberId = input.phoneNumberId?.trim();
  const apiVersion = input.apiVersion?.trim();
  const templateName = input.templateName?.trim();
  const templateLanguage = input.templateLanguage?.trim() || "pt_BR";
  const first = readPhone(input.recipientOne);
  const second = readPhone(input.recipientTwo);
  if (
    !accessToken ||
    /\s/u.test(accessToken) ||
    !phoneNumberId ||
    !/^\d+$/u.test(phoneNumberId) ||
    !apiVersion ||
    !/^v[1-9]\d*\.0$/u.test(apiVersion) ||
    !templateName ||
    !/^[a-z0-9_]{1,512}$/u.test(templateName) ||
    !/^[a-z]{2,3}(?:_[A-Z]{2})?$/u.test(templateLanguage) ||
    !first ||
    !second ||
    first === second ||
    !input.baseURL
  ) {
    return null;
  }

  try {
    return {
      accessToken,
      phoneNumberId,
      apiVersion,
      templateName,
      templateLanguage,
      recipients: [first, second],
      trustedOrigin: normalizeAuthOrigin(input.baseURL, {
        allowLocalHttp: false,
      }),
    };
  } catch {
    return null;
  }
}

interface WhatsAppResponse {
  messages?: { id?: unknown }[];
  error?: { code?: unknown };
}

export function createWhatsAppPaymentSender(
  configuration: AdministrativeWhatsAppConfiguration,
  recipient: 0 | 1,
  request: typeof fetch = fetch,
) {
  return async (job: TransactionalEmailJob) => {
    const total = job.totalAmountInCents;
    if (
      job.kind !== "payment_confirmed" ||
      total === null ||
      !Number.isSafeInteger(total) ||
      total <= 0
    ) {
      throw new Error("Pagamento inválido para aviso administrativo.");
    }
    const { reference, amount, url } = administrativeOrderDetails(
      job,
      configuration.trustedOrigin,
    );
    const endpoint =
      "https://graph.facebook.com/" +
      configuration.apiVersion +
      "/" +
      configuration.phoneNumberId +
      "/messages";
    let response: Response;
    let payload: WhatsAppResponse | null;
    try {
      response = await request(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${configuration.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: configuration.recipients[recipient],
          type: "template",
          template: {
            name: configuration.templateName,
            language: { code: configuration.templateLanguage },
            components: [
              {
                type: "body",
                parameters: [reference, amount, url].map((text) => ({
                  type: "text",
                  text,
                })),
              },
            ],
          },
        }),
      });
      payload = await response.json();
    } catch {
      throw new TransactionalEmailTransportError(
        "ambiguous",
        "WHATSAPP_RESPONSE_AMBIGUOUS",
      );
    }

    const code = payload?.error?.code;
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 409 &&
      typeof code === "number"
    ) {
      if (response.status === 429 || code === 130429 || code === 131056) {
        throw new TransactionalEmailTransportError(
          "temporary",
          "WHATSAPP_RATE_LIMITED",
        );
      }
      throw new TransactionalEmailTransportError(
        "permanent",
        "WHATSAPP_REJECTED_REQUEST",
      );
    }

    const id = payload?.messages?.[0]?.id;
    if (
      !response.ok ||
      typeof id !== "string" ||
      !/^wamid\.[A-Za-z0-9_+/=-]{1,154}$/u.test(id)
    ) {
      throw new TransactionalEmailTransportError(
        "ambiguous",
        "WHATSAPP_RESPONSE_AMBIGUOUS",
      );
    }
    return { providerMessageId: id };
  };
}
