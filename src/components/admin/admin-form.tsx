"use client";

import Link from "next/link";
import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import {
  createContext,
  Fragment,
  startTransition,
  useActionState,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useAdminUnsavedChanges } from "@/components/admin/admin-unsaved-changes";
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
  return JSON.stringify({
    values: [...new Set(fields.map((field) => field.name))]
      .sort()
      .map((name) => [name, values.getAll(name)]),
    drafts: fields.flatMap((field) =>
      field.dataset.adminDraft === undefined ? [] : [field.dataset.adminDraft],
    ),
  });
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

type AdminActionFormProps = {
  action: AdminFormAction;
  submitLabel: string;
  children: ReactNode | ((usingReference: boolean) => ReactNode);
  subject?: string;
  referenceDraft?: boolean;
  savedValues?: string;
  className?: string;
};

export function AdminActionForm(props: AdminActionFormProps) {
  const [instance, setInstance] = useState(0);
  const discard = useCallback(() => setInstance((value) => value + 1), []);
  return <AdminFormInstance {...props} discard={discard} key={instance} />;
}

function AdminFormInstance({
  action,
  submitLabel,
  children,
  subject,
  referenceDraft = false,
  savedValues,
  className = "grid gap-6",
  discard,
}: AdminActionFormProps & { discard: () => void }) {
  const [state, formAction, pending] = useActionState(
    action,
    initialAdminActionState,
  );
  const form = useRef<HTMLFormElement>(null);
  const baseline = useRef<string | undefined>(undefined);
  const [dirty, setDirty] = useState(referenceDraft);
  const [fields, setFields] = useState({
    response: state,
    savedValues,
    revision: 0,
    usingReference: referenceDraft,
  });

  const sync = fields.savedValues !== savedValues && !dirty && !pending;
  if (fields.response !== state || sync) {
    const saved = fields.response !== state && state.status === "success";
    setFields({
      response: state,
      savedValues: saved || sync ? savedValues : fields.savedValues,
      revision: fields.revision + (saved || sync ? 1 : 0),
      usingReference: fields.usingReference && !saved,
    });
  }

  const { revision, usingReference } = fields;
  const initializedRevision = useRef<number | undefined>(undefined);
  const changeFrame = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (initializedRevision.current !== revision && form.current) {
      initializedRevision.current = revision;
      baseline.current = formSnapshot(form.current);
      setDirty(usingReference);
    }
    return () => {
      if (changeFrame.current !== undefined) {
        cancelAnimationFrame(changeFrame.current);
        changeFrame.current = undefined;
      }
    };
  }, [revision, usingReference]);

  const isDirty = useCallback(() => {
    if (pending) return dirty;
    return (
      usingReference ||
      (!!form.current && formSnapshot(form.current) !== baseline.current)
    );
  }, [dirty, pending, usingReference]);
  useAdminUnsavedChanges({ isDirty, discard });

  function trackChange() {
    if (changeFrame.current !== undefined) return;
    changeFrame.current = requestAnimationFrame(() => {
      changeFrame.current = undefined;
      setDirty(isDirty());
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
          <fieldset className="contents" disabled={pending}>
            <Fragment key={revision}>
              {typeof children === "function"
                ? children(usingReference)
                : children}
            </Fragment>
          </fieldset>
          <div className="grid gap-3">
            {state.message && (state.status !== "success" || !dirty) ? (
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
              disabled={pending}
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
  ...inputProps
}: Pick<InputHTMLAttributes<HTMLInputElement>, "disabled" | "onChange"> & {
  label: string;
  name: string;
  defaultChecked?: boolean;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-border bg-background p-4 text-sm text-ink">
      <input
        {...inputProps}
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
