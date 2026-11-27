import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { MercadoPagoWebhookNotification } from "@/lib/payments/types";

const SAFE_IDENTIFIER = /^[A-Za-z0-9_-]{1,160}$/u;

export class MercadoPagoWebhookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MercadoPagoWebhookError";
  }
}

export function validateMercadoPagoSignature(input: {
  signature: string;
  requestId: string;
  dataId: string;
  secret: string;
  now?: Date;
  maximumSkewMilliseconds?: number;
}): { signatureSha256: string } {
  if (
    !SAFE_IDENTIFIER.test(input.requestId) ||
    !SAFE_IDENTIFIER.test(input.dataId) ||
    !input.secret
  ) {
    throw new MercadoPagoWebhookError("Assinatura inválida.");
  }
  const parts = new Map(
    input.signature.split(",").map((part) => {
      const [name, value] = part.trim().split("=", 2);
      return [name, value];
    }),
  );
  const timestamp = parts.get("ts");
  const receivedDigest = parts.get("v1");
  if (
    !timestamp ||
    !/^\d{10,13}$/u.test(timestamp) ||
    !receivedDigest ||
    !/^[a-f0-9]{64}$/u.test(receivedDigest)
  ) {
    throw new MercadoPagoWebhookError("Assinatura inválida.");
  }
  const numericTimestamp = Number(timestamp);
  const timestampMilliseconds =
    numericTimestamp < 1_000_000_000_000
      ? numericTimestamp * 1000
      : numericTimestamp;
  const maximumSkew = input.maximumSkewMilliseconds ?? 10 * 60 * 1000;
  if (
    !Number.isSafeInteger(timestampMilliseconds) ||
    Math.abs((input.now ?? new Date()).getTime() - timestampMilliseconds) >
      maximumSkew
  ) {
    throw new MercadoPagoWebhookError("Assinatura expirada.");
  }
  const manifest = `id:${input.dataId};request-id:${input.requestId};ts:${timestamp};`;
  const expectedDigest = createHmac("sha256", input.secret)
    .update(manifest)
    .digest("hex");
  const expected = Buffer.from(expectedDigest, "hex");
  const received = Buffer.from(receivedDigest, "hex");
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    throw new MercadoPagoWebhookError("Assinatura inválida.");
  }
  return {
    signatureSha256: createHash("sha256").update(input.signature).digest("hex"),
  };
}

export function parseMercadoPagoWebhook(
  rawBody: string,
  expectedDataId: string,
): { notification: MercadoPagoWebhookNotification; payloadSha256: string } {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    throw new MercadoPagoWebhookError("Notificação inválida.");
  }
  if (!value || typeof value !== "object") {
    throw new MercadoPagoWebhookError("Notificação inválida.");
  }
  const body = value as Record<string, unknown>;
  const data =
    body.data && typeof body.data === "object"
      ? (body.data as Record<string, unknown>)
      : null;
  const providerEventId = String(body.id ?? "");
  const resourceId = String(data?.id ?? "");
  if (
    !SAFE_IDENTIFIER.test(providerEventId) ||
    !SAFE_IDENTIFIER.test(resourceId) ||
    resourceId !== expectedDataId ||
    body.type !== "payment" ||
    typeof body.action !== "string" ||
    !/^payment\.(?:created|updated)$/u.test(body.action) ||
    typeof body.live_mode !== "boolean"
  ) {
    throw new MercadoPagoWebhookError("Notificação inválida.");
  }
  return {
    notification: {
      providerEventId,
      resourceId,
      type: "payment",
      action: body.action,
      liveMode: body.live_mode,
    },
    payloadSha256: createHash("sha256").update(rawBody).digest("hex"),
  };
}
