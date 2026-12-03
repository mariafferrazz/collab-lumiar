import "server-only";

import {
  parseCommerceValidationRequest,
  validateCommerceState,
} from "@/lib/commerce/validation";
import { isDemoShowcase } from "@/lib/demo-showcase";
import { publicCatalog } from "@/lib/server/catalog";

const MAX_REQUEST_BYTES = 24 * 1024;

function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return response({ error: "Envie os itens em JSON." }, 415);
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(contentLength) || contentLength > MAX_REQUEST_BYTES) {
    return response(
      { error: "A lista enviada excede o limite permitido." },
      413,
    );
  }
  const requestOrigin = request.headers.get("origin");
  const url = new URL(request.url);
  // O Next pode construir request.url com o hostname interno do processo.
  const host = isDemoShowcase
    ? (request.headers.get("host") ?? url.host)
    : url.host;
  if (requestOrigin && requestOrigin !== `${url.protocol}//${host}`) {
    return response({ error: "Origem não autorizada." }, 403);
  }
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return response(
        { error: "A lista enviada excede o limite permitido." },
        413,
      );
    }
    const state = parseCommerceValidationRequest(JSON.parse(rawBody));
    const productIds = [
      ...new Set([
        ...state.cart.map(({ productId }) => productId),
        ...state.favoriteProductIds,
      ]),
    ];
    const products = await publicCatalog.commerceProductsByIds(productIds);
    return response(validateCommerceState(state, products));
  } catch {
    return response(
      { error: "Não foi possível atualizar carrinho e favoritos agora." },
      400,
    );
  }
}
