import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const TIKTOK_WEBHOOK_TYPE = {
  orderStatus: 1,
  productStatus: 5,
  sellerDeauthorization: 6,
  authorizationExpiration: 7,
  cancellationStatus: 11,
  returnStatus: 12,
  productCategory: 18,
  inventoryChanged: 71,
} as const;

const MAX_BODY_BYTES = 1_048_576;
const sha256Hex = /^[a-f0-9]{64}$/;
const providerId = /^[A-Za-z0-9_-]{1,160}$/;
const decoder = new TextDecoder("utf-8", { fatal: true });

export interface TikTokShopWebhookEvent {
  externalShopId: string | null;
  deliveryKey: string;
  eventType: number;
  eventAt: Date;
  resourceId: string | null;
  resourceUpdatedAt: Date | null;
  payloadSha256: string;
}

class InvalidWebhook extends Error {
  constructor(readonly status: 400 | 401 | 413 | 415) {
    super("Notificação TikTok Shop inválida.");
  }
}

export function verifyTikTokShopWebhookSignature(
  appKey: string,
  appSecret: string,
  rawBody: Uint8Array,
  signature: string,
): boolean {
  if (!sha256Hex.test(signature)) return false;
  const expected = createHmac("sha256", appSecret)
    .update(appKey, "utf8")
    .update(rawBody)
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

async function readRawBody(request: Request): Promise<Buffer> {
  const length = request.headers.get("content-length");
  if (
    length !== null &&
    (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)
  ) {
    throw new InvalidWebhook(413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new InvalidWebhook(400);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new InvalidWebhook(413);
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, bytes);
  } finally {
    reader.releaseLock();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseId(value: unknown): string | null {
  return typeof value === "string" && providerId.test(value) ? value : null;
}

function parseTimestamp(value: unknown): Date | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    return null;
  const date = new Date(value * 1_000);
  return Number.isFinite(date.getTime()) ? date : null;
}

function parseEvent(rawBody: Buffer): TikTokShopWebhookEvent {
  let body: unknown;
  try {
    body = JSON.parse(decoder.decode(rawBody));
  } catch {
    throw new InvalidWebhook(400);
  }
  if (
    !isRecord(body) ||
    typeof body.type !== "number" ||
    !Number.isInteger(body.type) ||
    body.type < 1 ||
    body.type > 2_147_483_647 ||
    !isRecord(body.data)
  ) {
    throw new InvalidWebhook(400);
  }
  const eventAt = parseTimestamp(body.timestamp);
  const externalShopId = parseId(body.shop_id);
  if (!eventAt || (body.shop_id != null && !externalShopId))
    throw new InvalidWebhook(400);

  const payloadSha256 = createHash("sha256").update(rawBody).digest("hex");
  const notificationId = parseId(body.tts_notification_id);
  const inventoryEventId =
    body.type === TIKTOK_WEBHOOK_TYPE.inventoryChanged
      ? (parseId(body.event_id) ?? parseId(body.data.event_id))
      : null;
  const deliveryKey = inventoryEventId
    ? `inventory:${inventoryEventId}`
    : notificationId
      ? `notification:${notificationId}`
      : `sha256:${payloadSha256}`;
  const afterSale =
    body.type === TIKTOK_WEBHOOK_TYPE.cancellationStatus ||
    body.type === TIKTOK_WEBHOOK_TYPE.returnStatus;
  const resourceId =
    body.type === TIKTOK_WEBHOOK_TYPE.orderStatus
      ? parseId(body.data.order_id)
      : afterSale
        ? parseId(
            body.type === TIKTOK_WEBHOOK_TYPE.cancellationStatus
              ? body.data.cancel_id
              : body.data.return_id,
          )
        : null;
  const authorizationExpiration =
    body.type === TIKTOK_WEBHOOK_TYPE.authorizationExpiration;
  const expirySeconds = body.data.expiration_time;
  const resourceUpdatedAt =
    body.type === TIKTOK_WEBHOOK_TYPE.orderStatus ||
    body.type === TIKTOK_WEBHOOK_TYPE.returnStatus
      ? parseTimestamp(body.data.update_time)
      : authorizationExpiration &&
          typeof expirySeconds === "string" &&
          /^\d{1,12}$/.test(expirySeconds)
        ? parseTimestamp(Number(expirySeconds))
        : null;
  if (authorizationExpiration && (!externalShopId || !resourceUpdatedAt)) {
    throw new InvalidWebhook(400);
  }
  if (
    body.type === TIKTOK_WEBHOOK_TYPE.orderStatus &&
    (!externalShopId ||
      !resourceId ||
      !resourceUpdatedAt ||
      typeof body.data.order_status !== "string")
  ) {
    throw new InvalidWebhook(400);
  }
  if (
    afterSale &&
    (!externalShopId || !resourceId || !parseId(body.data.order_id))
  ) {
    throw new InvalidWebhook(400);
  }
  return {
    externalShopId,
    deliveryKey,
    eventType: body.type,
    eventAt,
    resourceId,
    resourceUpdatedAt,
    payloadSha256,
  };
}

export async function receiveTikTokShopWebhook(
  request: Request,
  options: {
    appKey: string;
    appSecret: string;
    persist(event: TikTokShopWebhookEvent): Promise<void>;
  },
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  try {
    const signature = request.headers.get("authorization") ?? "";
    if (!sha256Hex.test(signature)) throw new InvalidWebhook(401);
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    ) {
      throw new InvalidWebhook(415);
    }
    const rawBody = await readRawBody(request);
    if (
      !verifyTikTokShopWebhookSignature(
        options.appKey,
        options.appSecret,
        rawBody,
        signature,
      )
    ) {
      throw new InvalidWebhook(401);
    }
    await options.persist(parseEvent(rawBody));
    return Response.json({ received: true }, { status: 200, headers });
  } catch (error) {
    if (error instanceof InvalidWebhook) {
      return Response.json(
        { received: false },
        { status: error.status, headers },
      );
    }
    return Response.json({ received: false }, { status: 503, headers });
  }
}
