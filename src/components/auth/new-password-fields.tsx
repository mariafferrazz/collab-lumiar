"use client";

import { useId, useState } from "react";
import { PasswordField } from "@/components/auth/password-field";
import {
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
  type PasswordFieldError,
  passwordRequirements,
} from "@/lib/auth/validation";

export function NewPasswordFields({
  error,
  label = "Nova senha",
  confirmationLabel = "Confirme a nova senha",
}: {
  error?: PasswordFieldError;
  label?: string;
  confirmationLabel?: string;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const requirements = passwordRequirements.map(({ label, test }) => ({
    label,
    met: test(value),
  }));
  const satisfied = requirements.filter(({ met }) => met).length;

  return (
    <>
      <PasswordField
        id={`${id}-password`}
        name="password"
        label={label}
        autoComplete="new-password"
        minLength={AUTH_PASSWORD_MIN_LENGTH}
        maxLength={AUTH_PASSWORD_MAX_LENGTH}
        aria-describedby={`${id}-requirements`}
        error={error?.field === "password" ? error.message : undefined}
        onChange={(event) => setValue(event.currentTarget.value)}
        required
      />
      <div
        id={`${id}-requirements`}
        className="rounded-xl bg-brand/5 p-3 text-xs leading-5 text-muted"
      >
        <p className="font-semibold text-ink">Requisitos da senha</p>
        <ul className="mt-1 grid gap-1">
          {requirements.map(({ label, met }) => (
            <li
              key={label}
              className={`flex gap-2 ${met ? "font-semibold text-success" : "text-muted"}`}
            >
              <span aria-hidden="true" className="w-3 shrink-0">
                {met ? "✓" : "○"}
              </span>
              <span>
                {label}
                <span className="sr-only">
                  {met ? " (atendido)" : " (pendente)"}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-1">Máximo de 128 caracteres.</p>
        <p className="sr-only" role="status">
          {satisfied} de {requirements.length} requisitos atendidos.
        </p>
      </div>
      <PasswordField
        id={`${id}-confirmation`}
        name="passwordConfirmation"
        label={confirmationLabel}
        autoComplete="new-password"
        maxLength={AUTH_PASSWORD_MAX_LENGTH}
        error={
          error?.field === "passwordConfirmation" ? error.message : undefined
        }
        required
      />
    </>
  );
}
