"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

import { AuthMessage, AuthSubmitButton } from "@/components/auth/auth-form-ui";
import { NewPasswordFields } from "@/components/auth/new-password-fields";
import {
  type PasswordFieldError,
  validatePasswordPair,
} from "@/lib/auth/validation";
import { authClient } from "@/lib/auth-client";

export function ResetPasswordForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [fieldError, setFieldError] = useState<PasswordFieldError>();

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    if (search.get("error") || !search.get("token")) {
      setMessage("Este link é inválido ou expirou. Solicite um novo link.");
    }
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(undefined);
    setFieldError(undefined);
    const form = new FormData(event.currentTarget);
    const password = validatePasswordPair(
      String(form.get("password") ?? ""),
      String(form.get("passwordConfirmation") ?? ""),
    );
    const token = new URLSearchParams(window.location.search).get("token");

    if (!password.success) {
      setFieldError(password);
      return;
    }
    if (!token) {
      setMessage("Este link é inválido ou expirou. Solicite um novo link.");
      return;
    }

    setBusy(true);
    try {
      const result = await authClient.resetPassword({
        newPassword: password.data,
        token,
      });
      if (result.error) {
        setMessage(
          result.error.code === "INVALID_TOKEN"
            ? "Este link é inválido ou expirou. Solicite um novo link."
            : "Não foi possível redefinir a senha agora. Tente novamente.",
        );
        return;
      }
      router.push("/entrar?senha=alterada");
    } catch {
      setMessage("Não foi possível redefinir a senha. Solicite um novo link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-5" onSubmit={handleSubmit} noValidate>
      {message ? <AuthMessage>{message}</AuthMessage> : null}
      <NewPasswordFields error={fieldError} />
      <AuthSubmitButton busy={busy}>Redefinir senha</AuthSubmitButton>
    </form>
  );
}
