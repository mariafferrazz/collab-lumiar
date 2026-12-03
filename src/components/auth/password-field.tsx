"use client";

import { type InputHTMLAttributes, useState } from "react";

import { authInputClassName } from "@/components/auth/auth-form-ui";

type PasswordFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "id"
> & {
  id: string;
  label: string;
  error?: string;
};

export function PasswordField({
  id,
  label,
  error,
  "aria-describedby": describedBy,
  ...input
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const errorId = error ? `${id}-error` : undefined;

  return (
    <div className="grid min-w-0 gap-2">
      <label className="text-sm font-semibold text-ink" htmlFor={id}>
        {label}
      </label>
      <div className="relative min-w-0">
        <input
          {...input}
          id={id}
          type={visible ? "text" : "password"}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={
            [describedBy, errorId].filter(Boolean).join(" ") || undefined
          }
          className={`${authInputClassName} w-full min-w-0 pr-14`}
        />
        <button
          className="absolute inset-y-0 right-1 my-auto grid size-11 place-items-center rounded-lg text-brand hover:bg-brand/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
          type="button"
          aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
          aria-controls={id}
          onClick={() => setVisible(!visible)}
          disabled={input.disabled}
        >
          <svg
            aria-hidden="true"
            className="size-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 12s3.7-6 10-6 10 6 10 6-3.7 6-10 6-10-6-10-6Z" />
            <circle cx="12" cy="12" r="2.5" />
            {visible && <path d="m4 4 16 16" />}
          </svg>
        </button>
      </div>
      {error && (
        <p
          id={errorId}
          className="text-xs font-semibold text-error"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}
