import "server-only";

import { createHash } from "node:crypto";
import { quoteShipping, ShippingQuoteError } from "@/lib/server/shipping";
import { FixedWindowRateLimiter } from "@/lib/shipping/rate-limit";
import {
  parseShippingQuoteRequest,
  ShippingInputError,
} from "@/lib/shipping/validation";
import type { ShippingQuoteErrorResponse } from "@/types/shipping";

const MAX_REQUEST_BYTES = 12 * 1024;
const globalLimiter = new FixedWindowRateLimiter(60, 60_000, 1);
const clientLimiter = new FixedWindowRateLimiter(10, 60_000);

function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

function errorResponse(
  error: string,
  code: ShippingQuoteErrorResponse["code"],
  status: number,
) {
  return response({ error, code } satisfies ShippingQuoteErrorResponse, status);
}

function clientKey(request: Request): string {
  const address =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "local";
  return createHash("sha256").update(address).digest("hex");
}

export async function POST(request: Request) {
  if (
    !globalLimiter.allow("global") ||
    !clientLimiter.allow(clientKey(request))
  ) {
    return errorResponse(
      "Muitas cotações em sequência. Aguarde um instante.",
      "RATE_LIMITED",
      429,
    );
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return errorResponse("Envie a cotação em JSON.", "INVALID_REQUEST", 415);
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(contentLength) || contentLength > MAX_REQUEST_BYTES) {
    return errorResponse(
      "A solicitação excede o limite permitido.",
      "INVALID_REQUEST",
      413,
    );
  }
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== new URL(request.url).origin) {
    return errorResponse("Origem não autorizada.", "INVALID_REQUEST", 403);
  }
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return errorResponse(
        "A solicitação excede o limite permitido.",
        "INVALID_REQUEST",
        413,
      );
    }
    return response(
      await quoteShipping(parseShippingQuoteRequest(JSON.parse(rawBody))),
    );
  } catch (error) {
    if (error instanceof ShippingInputError || error instanceof SyntaxError) {
      return errorResponse(
        error instanceof ShippingInputError
          ? error.message
          : "Solicitação de frete inválida.",
        "INVALID_REQUEST",
        400,
      );
    }
    if (error instanceof ShippingQuoteError) {
      const unavailable = new Set([
        "ITEM_UNAVAILABLE",
        "PROFILE_MISSING",
        "PROVIDER_UNAVAILABLE",
      ]).has(error.code);
      return errorResponse(
        error.message,
        unavailable ? "SHIPPING_UNAVAILABLE" : "SERVICE_UNAVAILABLE",
        unavailable ? 422 : 503,
      );
    }
    return errorResponse(
      "Não foi possível calcular o frete agora.",
      "SERVICE_UNAVAILABLE",
      503,
    );
  }
}
