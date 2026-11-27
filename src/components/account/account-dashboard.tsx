"use client";

import Link from "next/link";
import type { InputHTMLAttributes, ReactNode } from "react";
import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useRef,
} from "react";

import {
  createAddressAction,
  deleteAddressAction,
  setDefaultAddressAction,
  updateAddressAction,
  updateProfileAction,
} from "@/app/minha-conta/actions";
import { LogoutButton } from "@/components/auth/logout-button";
import { hasAdminRole } from "@/lib/auth/permissions";
import type {
  CustomerAccountActionState,
  CustomerAddress,
  CustomerProfile,
} from "@/lib/customer-account/types";
import { initialCustomerAccountActionState } from "@/lib/customer-account/types";

type AccountFormAction = (
  state: CustomerAccountActionState,
  formData: FormData,
) => Promise<CustomerAccountActionState>;

const BRAZILIAN_STATES = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;

const FormStateContext = createContext<{
  state: CustomerAccountActionState;
  prefix: string;
}>({ state: initialCustomerAccountActionState, prefix: "account" });

function ActionFeedback({ state }: { state: CustomerAccountActionState }) {
  if (!state.message) return null;
  return (
    <p
      className={`rounded-xl border px-4 py-3 text-sm ${
        state.status === "success"
          ? "border-success/25 bg-success/10 text-success"
          : "border-error/25 bg-error/10 text-error"
      }`}
      role={state.status === "success" ? "status" : "alert"}
    >
      {state.message}
    </p>
  );
}

function FieldErrors({ name }: { name: string }) {
  const { state, prefix } = useContext(FormStateContext);
  const errors = state.fieldErrors?.[name];
  if (!errors?.length) return null;
  return (
    <span
      className="text-xs font-medium text-error"
      id={`${prefix}-${name}-error`}
    >
      {errors.join(" ")}
    </span>
  );
}

function AccountForm({
  action,
  children,
  prefix,
  submitLabel,
  resetOnSuccess = false,
}: {
  action: AccountFormAction;
  children: ReactNode;
  prefix: string;
  submitLabel: string;
  resetOnSuccess?: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(
    action,
    initialCustomerAccountActionState,
  );

  useEffect(() => {
    if (resetOnSuccess && state.status === "success") formRef.current?.reset();
  }, [resetOnSuccess, state.status]);

  return (
    <FormStateContext.Provider value={{ state, prefix }}>
      <form action={formAction} className="grid gap-5" noValidate ref={formRef}>
        <ActionFeedback state={state} />
        {children}
        <button
          aria-busy={pending}
          className="button-primary w-full sm:w-fit"
          disabled={pending}
          type="submit"
        >
          {pending ? "Salvando…" : submitLabel}
        </button>
      </form>
    </FormStateContext.Provider>
  );
}

function AccountTextField({
  label,
  name,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; name: string }) {
  const { prefix } = useContext(FormStateContext);
  const errorId = `${prefix}-${name}-error`;
  return (
    <label className="grid gap-2 text-sm font-bold text-ink">
      {label}
      <input
        {...props}
        aria-describedby={errorId}
        className="min-h-12 rounded-xl border border-border bg-background px-4 font-normal outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        name={name}
      />
      <FieldErrors name={name} />
    </label>
  );
}

function AddressFields({ address }: { address?: CustomerAddress }) {
  const { prefix } = useContext(FormStateContext);
  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2">
        <AccountTextField
          autoComplete="off"
          defaultValue={address?.label}
          label="Identificação"
          maxLength={60}
          name="label"
          placeholder="Casa, trabalho…"
          required
        />
        <AccountTextField
          autoComplete="name"
          defaultValue={address?.recipientName}
          label="Nome de quem recebe"
          maxLength={160}
          name="recipientName"
          required
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
        <AccountTextField
          autoComplete="postal-code"
          defaultValue={address?.postalCode}
          inputMode="numeric"
          label="CEP"
          maxLength={9}
          name="postalCode"
          placeholder="00000-000"
          required
        />
        <AccountTextField
          autoComplete="address-line1"
          defaultValue={address?.street}
          label="Logradouro"
          maxLength={200}
          name="street"
          required
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <AccountTextField
          autoComplete="address-line2"
          defaultValue={address?.number}
          label="Número"
          maxLength={30}
          name="number"
          required
        />
        <AccountTextField
          autoComplete="address-line2"
          defaultValue={address?.complement ?? ""}
          label="Complemento (opcional)"
          maxLength={120}
          name="complement"
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <AccountTextField
          autoComplete="address-level3"
          defaultValue={address?.neighborhood}
          label="Bairro"
          maxLength={120}
          name="neighborhood"
          required
        />
        <AccountTextField
          autoComplete="address-level2"
          defaultValue={address?.city}
          label="Cidade"
          maxLength={120}
          name="city"
          required
        />
      </div>
      <label className="grid gap-2 text-sm font-bold text-ink sm:max-w-48">
        UF
        <select
          aria-describedby={`${prefix}-stateCode-error`}
          autoComplete="address-level1"
          className="min-h-12 rounded-xl border border-border bg-background px-4 font-normal outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          defaultValue={address?.stateCode ?? "RJ"}
          name="stateCode"
          required
        >
          {BRAZILIAN_STATES.map((state) => (
            <option key={state} value={state}>
              {state}
            </option>
          ))}
        </select>
        <FieldErrors name="stateCode" />
      </label>
      {address?.isDefault ? (
        <input name="isDefault" type="hidden" value="true" />
      ) : (
        <label className="flex items-start gap-3 rounded-xl border border-border bg-background p-4 text-sm text-ink">
          <input
            className="mt-1 size-4 accent-brand"
            name="isDefault"
            type="checkbox"
          />
          <span>
            <strong>Usar como endereço principal</strong>
            <span className="mt-1 block text-xs text-muted">
              O primeiro endereço cadastrado se torna principal automaticamente.
            </span>
          </span>
        </label>
      )}
    </>
  );
}

function MutationForm({
  action,
  addressId,
  label,
  confirmMessage,
  danger = false,
}: {
  action: AccountFormAction;
  addressId: string;
  label: string;
  confirmMessage?: string;
  danger?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    initialCustomerAccountActionState,
  );
  return (
    <form
      action={formAction}
      className="grid gap-2"
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) {
          event.preventDefault();
        }
      }}
    >
      <input name="addressId" type="hidden" value={addressId} />
      <button
        className={
          danger
            ? "inline-flex min-h-10 items-center justify-center rounded-full border border-error/35 px-4 text-xs font-bold text-error hover:bg-error hover:text-white"
            : "button-secondary min-h-10 px-4 text-xs"
        }
        disabled={pending}
        type="submit"
      >
        {pending ? "Aguarde…" : label}
      </button>
      <ActionFeedback state={state} />
    </form>
  );
}

function formatPostalCode(value: string): string {
  return `${value.slice(0, 5)}-${value.slice(5)}`;
}

function AddressCard({ address }: { address: CustomerAddress }) {
  return (
    <article className="rounded-2xl border border-brand/15 bg-surface p-5 shadow-[0_18px_50px_rgba(82,31,33,0.06)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-2xl text-brand">
              {address.label}
            </h3>
            {address.isDefault ? (
              <span className="rounded-full bg-brand px-3 py-1 text-[0.65rem] font-bold uppercase tracking-[0.16em] text-white">
                Principal
              </span>
            ) : null}
          </div>
          <address className="mt-3 not-italic leading-7 text-muted">
            <strong className="text-ink">{address.recipientName}</strong>
            <br />
            {address.street}, {address.number}
            {address.complement ? ` · ${address.complement}` : ""}
            <br />
            {address.neighborhood} · {address.city}/{address.stateCode}
            <br />
            CEP {formatPostalCode(address.postalCode)}
          </address>
        </div>
        <div className="grid gap-2">
          {!address.isDefault ? (
            <MutationForm
              action={setDefaultAddressAction}
              addressId={address.id}
              label="Tornar principal"
            />
          ) : null}
          <MutationForm
            action={deleteAddressAction}
            addressId={address.id}
            confirmMessage="Excluir este endereço?"
            danger
            label="Excluir"
          />
        </div>
      </div>
      <details className="mt-5 border-t border-border pt-4">
        <summary className="cursor-pointer font-bold text-brand">
          Editar endereço
        </summary>
        <div className="mt-5">
          <AccountForm
            action={updateAddressAction}
            prefix={`edit-${address.id}`}
            submitLabel="Salvar endereço"
          >
            <input name="addressId" type="hidden" value={address.id} />
            <AddressFields address={address} />
          </AccountForm>
        </div>
      </details>
    </article>
  );
}

export function AccountDashboard({
  profile,
  addresses,
}: {
  profile: CustomerProfile;
  addresses: CustomerAddress[];
}) {
  const administrator = hasAdminRole(profile.role);

  return (
    <div className="grid gap-8">
      <section className="rounded-[2rem] border border-brand/15 bg-surface p-6 shadow-[0_24px_70px_rgba(82,31,33,0.08)] sm:p-10">
        <p className="eyebrow">Minha conta</p>
        <h1 className="mt-4 font-display text-4xl text-brand sm:text-5xl">
          Olá, {profile.name}.
        </h1>
        <dl className="mt-8 grid gap-4 rounded-2xl bg-background p-5 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-bold text-ink">E-mail</dt>
            <dd className="mt-1 break-all text-muted">{profile.email}</dd>
          </div>
          <div>
            <dt className="font-bold text-ink">Perfil</dt>
            <dd className="mt-1 text-muted">
              {administrator ? "Administradora" : "Cliente"}
            </dd>
          </div>
        </dl>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link className="button-secondary" href="/minha-conta/pedidos">
            Histórico de pedidos
          </Link>
          {administrator ? (
            <Link className="button-secondary" href="/admin">
              Painel administrativo
            </Link>
          ) : null}
          <LogoutButton />
        </div>
      </section>

      <section className="rounded-[2rem] border border-brand/15 bg-surface p-6 sm:p-8">
        <p className="eyebrow">Dados pessoais</p>
        <h2 className="mt-3 font-display text-3xl text-brand">Seu perfil</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Por segurança, papel, identificador, e-mail e verificação não podem
          ser alterados aqui.
        </p>
        <div className="mt-6 max-w-xl">
          <AccountForm
            action={updateProfileAction}
            prefix="profile"
            submitLabel="Salvar nome"
          >
            <AccountTextField
              autoComplete="name"
              defaultValue={profile.name}
              label="Nome"
              maxLength={160}
              name="name"
              required
            />
          </AccountForm>
        </div>
      </section>

      <section aria-labelledby="enderecos-titulo" className="grid gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Entrega</p>
            <h2
              className="mt-3 font-display text-3xl text-brand"
              id="enderecos-titulo"
            >
              Seus endereços
            </h2>
          </div>
          <span className="text-sm text-muted">
            {addresses.length}{" "}
            {addresses.length === 1 ? "endereço" : "endereços"}
          </span>
        </div>

        {addresses.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-brand/25 bg-surface p-6 text-muted">
            Você ainda não cadastrou um endereço. Nenhum dado será preenchido
            automaticamente.
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {addresses.map((address) => (
              <AddressCard address={address} key={address.id} />
            ))}
          </div>
        )}

        <details
          className="rounded-2xl border border-brand/15 bg-surface p-5 sm:p-6"
          open={addresses.length === 0}
        >
          <summary className="cursor-pointer font-display text-2xl text-brand">
            Cadastrar novo endereço
          </summary>
          <div className="mt-6">
            <AccountForm
              action={createAddressAction}
              prefix="create-address"
              resetOnSuccess
              submitLabel="Cadastrar endereço"
            >
              <AddressFields />
            </AccountForm>
          </div>
        </details>
      </section>
    </div>
  );
}
