"use client";

import Link from "next/link";
import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import {
  createContext,
  startTransition,
  useActionState,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import type { AdminActionState } from "@/lib/admin/types";
import { initialAdminActionState } from "@/lib/admin/types";

type AdminFormAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

const StateContext = createContext<AdminActionState>(initialAdminActionState);

function useFieldFeedback(name: string, hint?: string) {
  const id = useId();
  const errors = useContext(StateContext).fieldErrors?.[name];
  const invalid = !!errors?.length;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = invalid ? `${id}-error` : undefined;
  return {
    hintId,
    attributes: {
      "aria-invalid": invalid || undefined,
      "aria-describedby":
        [hintId, errorId].filter(Boolean).join(" ") || undefined,
    },
    feedback: invalid ? (
      <span className="text-xs font-medium text-error" id={errorId}>
        {errors.join(" ")}
      </span>
    ) : null,
  };
}

const DraftContext = createContext<() => void>(() => {});

export function useAdminDraftChange() {
  return useContext(DraftContext);
}

function formSnapshot(form: HTMLFormElement) {
  const fields = Array.from(form.elements).filter(
    (
      field,
    ): field is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
      (field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement ||
        field instanceof HTMLSelectElement) &&
      Boolean(field.name) &&
      (field.type !== "hidden" || field.hasAttribute("data-admin-track")),
  );
  const values = new FormData(form);
  return JSON.stringify(
    [...new Set(fields.map((field) => field.name))]
      .sort()
      .map((name) => [name, values.getAll(name)]),
  );
}

export function AdminFormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="grid min-w-0 gap-4 rounded-xl border border-border bg-background p-4 sm:p-5">
      <legend className="px-2 text-sm font-bold text-brand">{title}</legend>
      {description && (
        <p className="text-xs leading-5 text-muted">{description}</p>
      )}
      {children}
    </fieldset>
  );
}

export function AdminActionForm({
  action,
  submitLabel,
  children,
  subject,
  referenceDraft = false,
  syncSavedValues = false,
  className = "grid gap-6",
}: {
  action: AdminFormAction;
  submitLabel: string;
  children: ReactNode;
  subject?: string;
  referenceDraft?: boolean;
  syncSavedValues?: boolean;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    initialAdminActionState,
  );
  const form = useRef<HTMLFormElement>(null);
  const baseline = useRef<string | undefined>(undefined);
  const [dirty, setDirty] = useState(referenceDraft);

  useEffect(() => {
    const element = form.current;
    if (!element || pending) return;
    if (state.status === "success") {
      if (syncSavedValues) element.reset();
      baseline.current = formSnapshot(element);
      setDirty(false);
    } else if (baseline.current === undefined) {
      baseline.current = formSnapshot(element);
    }
  }, [state, pending, syncSavedValues]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function trackChange() {
    requestAnimationFrame(() => {
      if (form.current) {
        setDirty(
          (referenceDraft && state.status !== "success") ||
            formSnapshot(form.current) !== baseline.current,
        );
      }
    });
  }

  return (
    <StateContext.Provider value={state}>
      <DraftContext.Provider value={trackChange}>
        <form
          action={formAction}
          className={className}
          noValidate
          onChange={trackChange}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            const data = new FormData(event.currentTarget);
            startTransition(() => formAction(data));
          }}
          ref={form}
        >
          {dirty && !pending && (
            <p
              className="rounded-xl border border-warning/25 bg-warning/8 px-4 py-3 text-sm text-ink"
              role="status"
            >
              Alterações não salvas
            </p>
          )}
          {children}
          <div className="grid gap-3">
            {state.message ? (
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  state.status === "success"
                    ? "border-success/25 bg-success/10 text-success"
                    : "border-error/25 bg-error/10 text-error"
                }`}
                role={state.status === "success" ? "status" : "alert"}
              >
                {(state.recordLabel ?? subject) && (
                  <strong className="mb-1 block">
                    {state.recordLabel ?? subject}
                  </strong>
                )}
                <p>{state.message}</p>
                {!!state.changedFields?.length && (
                  <p className="mt-1">
                    Campos alterados — {state.changedFields.join(", ")}.
                  </p>
                )}
                {state.recordUrl && (
                  <Link
                    className="text-link mt-2 inline-block"
                    href={state.recordUrl}
                  >
                    Abrir cadastro salvo
                  </Link>
                )}
              </div>
            ) : null}
            <button
              aria-busy={pending}
              className="button-primary w-full sm:w-fit"
              disabled={pending || (!!state.recordUrl && !dirty)}
              type="submit"
            >
              {pending ? "Salvando…" : submitLabel}
            </button>
          </div>
        </form>
      </DraftContext.Provider>
    </StateContext.Provider>
  );
}

export function AdminTextField({
  label,
  hint,
  name,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  name: string;
  hint?: string;
}) {
  const { attributes, feedback, hintId } = useFieldFeedback(name, hint);
  return (
    <label className="grid gap-2 text-sm font-bold text-ink">
      {label}
      <input
        {...props}
        {...attributes}
        className="min-h-12 min-w-0 rounded-xl border border-border bg-background px-4 font-normal outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        name={name}
      />
      {hint ? (
        <span className="text-xs font-normal text-muted" id={hintId}>
          {hint}
        </span>
      ) : null}
      {feedback}
    </label>
  );
}

export function AdminTextareaField({
  label,
  hint,
  name,
  defaultValue,
  rows = 6,
  required,
}: {
  label: string;
  hint?: string;
  name: string;
  defaultValue?: string | null;
  rows?: number;
  required?: boolean;
}) {
  const { attributes, feedback, hintId } = useFieldFeedback(name, hint);
  return (
    <label className="grid gap-2 text-sm font-bold text-ink">
      {label}
      <textarea
        {...attributes}
        className="min-w-0 rounded-xl border border-border bg-background px-4 py-3 font-normal outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        defaultValue={defaultValue ?? ""}
        name={name}
        required={required}
        rows={rows}
      />
      {hint ? (
        <span className="text-xs font-normal text-muted" id={hintId}>
          {hint}
        </span>
      ) : null}
      {feedback}
    </label>
  );
}

export function AdminSelectField({
  label,
  name,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  name: string;
  children: ReactNode;
}) {
  const { attributes, feedback } = useFieldFeedback(name);
  return (
    <label className="grid gap-2 text-sm font-bold text-ink">
      {label}
      <select
        {...props}
        {...attributes}
        className="min-h-12 min-w-0 rounded-xl border border-border bg-background px-4 font-normal outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        name={name}
      >
        {children}
      </select>
      {feedback}
    </label>
  );
}

export function AdminCheckboxField({
  label,
  name,
  defaultChecked,
  hint,
}: {
  label: string;
  name: string;
  defaultChecked?: boolean;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-border bg-background p-4 text-sm text-ink">
      <input
        className="mt-1 size-4 accent-brand"
        defaultChecked={defaultChecked}
        name={name}
        type="checkbox"
      />
      <span>
        <strong>{label}</strong>
        {hint ? (
          <span className="mt-1 block text-xs text-muted">{hint}</span>
        ) : null}
      </span>
    </label>
  );
}

export function AdminMutationForm({
  action,
  fields,
  label,
  confirmMessage,
  tone = "secondary",
}: {
  action: AdminFormAction;
  fields: Record<string, string>;
  label: string;
  confirmMessage?: string;
  tone?: "primary" | "secondary" | "danger";
}) {
  const [state, formAction, pending] = useActionState(
    action,
    initialAdminActionState,
  );
  const className =
    tone === "primary"
      ? "button-primary"
      : tone === "danger"
        ? "inline-flex min-h-10 items-center justify-center rounded-full border border-error/35 px-4 text-xs font-bold text-error hover:bg-error hover:text-white"
        : "button-secondary min-h-10 px-4 text-xs";

  return (
    <form
      action={formAction}
      className="inline-flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) {
          event.preventDefault();
        }
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} name={name} type="hidden" value={value} />
      ))}
      <button className={className} disabled={pending} type="submit">
        {pending ? "Aguarde…" : label}
      </button>
      {state.message ? (
        <span
          className={`text-xs ${state.status === "success" ? "text-success" : "text-error"}`}
          role={state.status === "success" ? "status" : "alert"}
        >
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
