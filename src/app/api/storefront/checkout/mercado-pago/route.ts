import "server-only";

import { hasCustomerAccountRole } from "@/lib/auth/permissions";
import { readSession } from "@/lib/server/auth-session";
import {
  CheckoutOperationError,
  createMercadoPagoCheckout,
} from "@/lib/server/payments";
import { FixedWindowRateLimiter } from "@/lib/shipping/rate-limit";

const MAX_REQUEST_BYTES = 16 * 1024;
const limiter = new FixedWindowRateLimiter(5, 60_000);

function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

function clientKey(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "local"
  );
}

export async function POST(request: Request) {
  if (!limiter.allow(clientKey(request))) {
    return response({ error: "Aguarde antes de tentar novamente." }, 429);
  }
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== new URL(request.url).origin) {
    return response({ error: "Origem não autorizada." }, 403);
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return response({ error: "Envie os dados em JSON." }, 415);
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(contentLength) || contentLength > MAX_REQUEST_BYTES) {
    return response({ error: "Solicitação muito grande." }, 413);
  }
  const session = await readSession();
  if (!session) return response({ error: "Autenticação necessária." }, 401);
  if (!hasCustomerAccountRole(session.user.role)) {
    return response({ error: "Acesso não autorizado." }, 403);
  }
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return response({ error: "Solicitação muito grande." }, 413);
    }
    const result = await createMercadoPagoCheckout({
      customerUserId: session.user.id,
      customerEmail: session.user.email,
      untrustedInput: JSON.parse(rawBody),
    });
    return response(result, 201);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return response({ error: "Dados do checkout inválidos." }, 400);
    }
    if (error instanceof CheckoutOperationError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "CHECKOUT_DISABLED"
            ? 503
            : 502;
      return response(
        {
          error:
            error.code === "INVALID_INPUT" || error.code === "CHECKOUT_DISABLED"
              ? error.message
              : "O checkout está temporariamente indisponível.",
        },
        status,
      );
    }
    return response({ error: "Não foi possível preparar o checkout." }, 500);
  }
}
