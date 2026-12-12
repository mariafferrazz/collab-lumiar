import "server-only";

import { hasAdminRole } from "@/lib/auth/permissions";
import { MediaOperationError } from "@/lib/media/types";
import { authBaseURL } from "@/lib/server/auth";
import { readSession } from "@/lib/server/auth-session";

const uploadRateState = globalThis as typeof globalThis & {
  collabMediaUploadAttempts?: Map<string, number[]>;
};
uploadRateState.collabMediaUploadAttempts ??= new Map();

export async function requireAdminApiSession() {
  const session = await readSession();
  if (!session) {
    throw new MediaOperationError(
      "AUTHENTICATION_REQUIRED",
      "Autenticação necessária.",
      401,
    );
  }
  if (!hasAdminRole(session.user.role)) {
    throw new MediaOperationError(
      "ADMIN_REQUIRED",
      "Permissão administrativa necessária.",
      403,
    );
  }
  return session;
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  // The framework URL can use the internal origin behind the Railway proxy.
  if (origin !== authBaseURL) {
    throw new MediaOperationError(
      "ORIGIN_REJECTED",
      "A origem da requisição foi recusada.",
      403,
    );
  }
}

export function assertUploadRateLimit(userId: string): void {
  const now = Date.now();
  const windowStart = now - 5 * 60 * 1000;
  const attempts = (
    uploadRateState.collabMediaUploadAttempts?.get(userId) ?? []
  ).filter((timestamp) => timestamp > windowStart);
  if (attempts.length >= 20) {
    throw new MediaOperationError(
      "UPLOAD_RATE_LIMITED",
      "Muitas tentativas de upload. Aguarde alguns minutos.",
      429,
    );
  }
  attempts.push(now);
  uploadRateState.collabMediaUploadAttempts?.set(userId, attempts);
}

export function mediaErrorResponse(error: unknown): Response {
  if (error instanceof MediaOperationError) {
    return Response.json(
      { ok: false, code: error.code, message: error.message },
      { status: error.status },
    );
  }
  return Response.json(
    {
      ok: false,
      code: "MEDIA_OPERATION_FAILED",
      message: "Não foi possível concluir a operação de mídia.",
    },
    { status: 500 },
  );
}
