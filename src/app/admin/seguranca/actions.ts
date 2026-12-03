"use server";

import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";

import {
  type PasswordFieldError,
  validatePasswordPair,
} from "@/lib/auth/validation";
import { auth } from "@/lib/server/auth";
import { requireAdminSession } from "@/lib/server/auth-session";
import { FixedWindowRateLimiter } from "@/lib/shipping/rate-limit";

const attempts = new FixedWindowRateLimiter(5, 60_000);

export type ChangePasswordResult =
  | { success: true }
  | {
      success: false;
      message: string;
      field?: PasswordFieldError["field"] | "currentPassword";
    };

export async function changeOwnPassword(
  form: FormData,
): Promise<ChangePasswordResult> {
  const session = await requireAdminSession();
  const currentPassword = form.get("currentPassword");
  if (typeof currentPassword !== "string" || !currentPassword) {
    return {
      success: false,
      field: "currentPassword",
      message: "Informe sua senha atual.",
    };
  }
  const validation = validatePasswordPair(
    String(form.get("password") ?? ""),
    String(form.get("passwordConfirmation") ?? ""),
  );
  if (!validation.success) return validation;
  if (!attempts.allow(session.user.id)) {
    return {
      success: false,
      message: "Muitas tentativas. Aguarde um minuto e tente novamente.",
    };
  }

  try {
    await auth.api.changePassword({
      headers: await headers(),
      body: {
        currentPassword,
        newPassword: validation.data,
        revokeOtherSessions: false,
      },
    });
    return { success: true };
  } catch (error) {
    if (isAPIError(error) && error.body?.code === "INVALID_PASSWORD") {
      return {
        success: false,
        field: "currentPassword",
        message: "A senha atual está incorreta.",
      };
    }
    return {
      success: false,
      message: "Não foi possível alterar a senha agora. Tente novamente.",
    };
  }
}
