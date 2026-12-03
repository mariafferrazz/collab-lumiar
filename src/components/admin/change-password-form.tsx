"use client";

import { type FormEvent, useState } from "react";
import {
  type ChangePasswordResult,
  changeOwnPassword,
} from "@/app/admin/seguranca/actions";
import { AuthMessage, AuthSubmitButton } from "@/components/auth/auth-form-ui";
import { NewPasswordFields } from "@/components/auth/new-password-fields";
import { PasswordField } from "@/components/auth/password-field";
import { validatePasswordPair } from "@/lib/auth/validation";

export function ChangePasswordForm() {
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<ChangePasswordResult>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(undefined);
    const data = new FormData(event.currentTarget);
    if (!data.get("currentPassword")) {
      setResult({
        success: false,
        field: "currentPassword",
        message: "Informe sua senha atual.",
      });
      return;
    }
    const validation = validatePasswordPair(
      String(data.get("password") ?? ""),
      String(data.get("passwordConfirmation") ?? ""),
    );
    if (!validation.success) {
      setResult(validation);
      return;
    }
    setBusy(true);
    try {
      const outcome = await changeOwnPassword(data);
      setResult(outcome);
      if (outcome.success) setVersion((previous) => previous + 1);
    } catch {
      setResult({
        success: false,
        message: "Não foi possível confirmar a alteração. Tente novamente.",
      });
    } finally {
      setBusy(false);
    }
  }

  const error = result?.success === false ? result : undefined;
  const newError =
    error?.field === "password" || error?.field === "passwordConfirmation"
      ? { field: error.field, message: error.message }
      : undefined;

  return (
    <form className="grid gap-5" onSubmit={submit} noValidate>
      {result?.success && (
        <AuthMessage tone="success">
          Senha alterada com sucesso. Sua sessão continua ativa.
        </AuthMessage>
      )}
      {error && !error.field && <AuthMessage>{error.message}</AuthMessage>}
      <fieldset key={version} disabled={busy} className="grid min-w-0 gap-5">
        <PasswordField
          id="current-password"
          name="currentPassword"
          label="Senha atual"
          autoComplete="current-password"
          required
          error={error?.field === "currentPassword" ? error.message : undefined}
        />
        <NewPasswordFields error={newError} />
      </fieldset>
      <AuthSubmitButton busy={busy}>Salvar nova senha</AuthSubmitButton>
    </form>
  );
}
