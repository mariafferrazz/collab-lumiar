import "server-only";

import {
  MercadoPagoWebhookError,
  parseMercadoPagoWebhook,
  validateMercadoPagoSignature,
} from "@/lib/payments/webhook";
import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";
import { processMercadoPagoWebhook } from "@/lib/server/payments";
import { FixedWindowRateLimiter } from "@/lib/shipping/rate-limit";

const MAX_REQUEST_BYTES = 16 * 1024;
const limiter = new FixedWindowRateLimiter(300, 60_000, 1);

function response(body: unknown, status: number) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

export async function POST(request: Request) {
  if (!limiter.allow("mercado-pago-webhook")) {
    return response({ error: "Limite temporário excedido." }, 429);
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return response({ error: "Formato inválido." }, 415);
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(contentLength) || contentLength > MAX_REQUEST_BYTES) {
    return response({ error: "Notificação muito grande." }, 413);
  }
  const url = new URL(request.url);
  const dataId = url.searchParams.get("data.id") ?? "";
  if (url.searchParams.get("type") !== "payment") {
    return response({ error: "Tópico não suportado." }, 400);
  }
  const signature = request.headers.get("x-signature") ?? "";
  const requestId = request.headers.get("x-request-id") ?? "";
  const secret = getOptionalServerEnvironmentVariable(
    "MERCADO_PAGO_WEBHOOK_SECRET",
  );
  if (!secret) {
    return response({ error: "Webhook indisponível." }, 503);
  }
  try {
    const { signatureSha256 } = validateMercadoPagoSignature({
      signature,
      requestId,
      dataId,
      secret,
    });
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return response({ error: "Notificação muito grande." }, 413);
    }
    const { notification, payloadSha256 } = parseMercadoPagoWebhook(
      rawBody,
      dataId,
    );
    await processMercadoPagoWebhook({
      notification,
      requestId,
      signatureSha256,
      payloadSha256,
    });
    return response({ received: true }, 200);
  } catch (error) {
    if (error instanceof MercadoPagoWebhookError) {
      return response({ error: error.message }, 401);
    }
    return response({ error: "Falha temporária no processamento." }, 500);
  }
}
