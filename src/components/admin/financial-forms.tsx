"use client";

import {
  AdminActionForm,
  AdminCheckboxField,
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/admin-form";
import type { AdminActionState } from "@/lib/admin/types";
import { formatPriceInput } from "@/lib/admin/validation";

type FormAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

export function FinancialPolicyForm({ action }: { action: FormAction }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <AdminActionForm action={action} submitLabel="Registrar política">
      <div className="grid gap-4 sm:grid-cols-3">
        <AdminTextField
          label="Código *"
          name="code"
          placeholder="COLLAB_STANDARD"
          required
        />
        <AdminTextField
          defaultValue={1}
          label="Versão *"
          min={1}
          name="version"
          required
          type="number"
        />
        <AdminTextField
          defaultValue={today}
          label="Início da vigência *"
          name="effectiveFrom"
          required
          type="date"
        />
        <AdminTextField
          label="Fim da vigência"
          name="effectiveUntil"
          type="date"
        />
      </div>
      <AdminTextareaField
        hint="Ata, decisão assinada ou referência interna verificável. Não inclua credenciais."
        label="Fonte da aprovação *"
        name="source"
        required
        rows={3}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ValueCard label="Adicional comercial" value="60% sobre a base" />
        <ValueCard label="Artista" value="60% do preço final" />
        <ValueCard label="Desenvolvedora" value="20% antes dos encargos" />
        <ValueCard label="Organizadora" value="20% antes dos encargos" />
      </div>
      <AdminCheckboxField
        hint="Após aprovada, a versão não poderá ser editada nem excluída. Correções exigem nova versão."
        label="Aprovar esta versão agora"
        name="approve"
      />
    </AdminActionForm>
  );
}

export function FinancialChargeRuleForm({ action }: { action: FormAction }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <AdminActionForm action={action} submitLabel="Registrar parâmetro">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <AdminSelectField label="Tipo *" name="kind" required>
          <option value="payment_fee">Taxa de pagamento</option>
          <option value="tax">Tributo</option>
        </AdminSelectField>
        <AdminTextField label="Nome *" maxLength={160} name="name" required />
        <AdminTextField
          hint="Obrigatória para taxa de pagamento, por exemplo pix ou credit_card."
          label="Modalidade"
          maxLength={60}
          name="paymentMethod"
        />
        <AdminTextField
          defaultValue="0,00"
          hint="Percentual exato, com até duas casas."
          inputMode="decimal"
          label="Percentual (%) *"
          name="percentage"
          required
        />
        <AdminTextField
          defaultValue="0,00"
          inputMode="decimal"
          label="Valor fixo (R$)"
          name="fixedAmount"
        />
        <AdminSelectField
          label="Base de incidência *"
          name="incidenceBase"
          required
        >
          <option value="commercial_base">Preço comercial base</option>
          <option value="final_merchandise">Preço final da mercadoria</option>
          <option value="shipping">Frete</option>
          <option value="transaction_total">Total da transação</option>
        </AdminSelectField>
        <AdminSelectField label="Aplicação *" name="applicationScope" required>
          <option value="per_item">Por item</option>
          <option value="per_order">Uma vez por pedido</option>
        </AdminSelectField>
        <AdminTextField
          defaultValue={today}
          label="Início da vigência *"
          name="effectiveFrom"
          required
          type="date"
        />
        <AdminTextField
          label="Fim da vigência"
          name="effectiveUntil"
          type="date"
        />
      </div>
      <AdminTextareaField
        hint="Condição comercial confirmada ou orientação contábil. Não trate estimativas como oficiais."
        label="Fonte validada *"
        name="source"
        required
        rows={3}
      />
      <AdminCheckboxField
        hint="Aprovação torna a regra imutável. Uma mudança futura exige outra regra com nova vigência."
        label="Aprovar este parâmetro agora"
        name="approve"
      />
    </AdminActionForm>
  );
}

export function FinancialReconciliationForm({
  action,
  snapshotId,
  idempotencyKey,
  provider,
}: {
  action: FormAction;
  snapshotId: string;
  idempotencyKey: string;
  provider?: {
    fee: number | null;
    withholding: number | null;
    net: number | null;
  };
}) {
  const now = new Date();
  const localDateTime = new Date(
    now.getTime() - now.getTimezoneOffset() * 60_000,
  )
    .toISOString()
    .slice(0, 16);
  return (
    <AdminActionForm action={action} submitLabel="Confirmar conciliação">
      <input name="snapshotId" type="hidden" value={snapshotId} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminTextField
          inputMode="decimal"
          defaultValue={formatPriceInput(provider?.fee ?? null)}
          label="Taxa efetiva do vendedor (R$) *"
          name="actualPaymentFee"
          placeholder="0,00"
          required
        />
        <AdminTextField
          hint={
            provider
              ? "Informe apenas tributos devidos além das retenções. Zero exige confirmação fiscal."
              : "Informe zero somente quando confirmado."
          }
          inputMode="decimal"
          label={
            provider
              ? "Tributo adicional apurado (R$) *"
              : "Tributo efetivo (R$) *"
          }
          name="actualTax"
          placeholder="0,00"
          required
        />
        <AdminTextField
          inputMode="decimal"
          defaultValue={formatPriceInput(provider?.net ?? null)}
          label="Líquido recebido e disponível (R$) *"
          name="netReceived"
          required
        />
        <AdminTextField
          defaultValue={localDateTime}
          label="Confirmação *"
          name="confirmedAt"
          required
          type="datetime-local"
        />
        {provider ? (
          <>
            <AdminTextField
              defaultValue={formatPriceInput(provider.withholding)}
              hint="Confirme pelo pagamento ou extrato do provedor."
              inputMode="decimal"
              label="Retenções fiscais do provedor (R$) *"
              name="withholding"
              required
            />
            <AdminTextField
              hint="Informe a soma das despesas aplicáveis ao pedido. Exclua taxas, tributos e o frete cobrado separadamente."
              inputMode="decimal"
              label="Despesas da loja (R$) *"
              name="operatingExpense"
              required
            />
            <AdminTextField
              hint="Referência da apuração completa confirmada com a contabilidade."
              label="Referência fiscal *"
              maxLength={200}
              name="fiscalReference"
              required
            />
          </>
        ) : null}
      </div>
      <AdminTextField
        hint="Identificador verificável do extrato ou conciliação; não inclua credenciais."
        label="Referência *"
        maxLength={200}
        name="reference"
        required
      />
    </AdminActionForm>
  );
}

export function FinancialPayoutForm({
  action,
  payableId,
  idempotencyKey,
  maximumInCents,
}: {
  action: FormAction;
  payableId: string;
  idempotencyKey: string;
  maximumInCents: number;
}) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <AdminActionForm
      action={action}
      key={payableId}
      savedValues={String(maximumInCents)}
      submitLabel="Registrar repasse"
    >
      <input name="payableId" type="hidden" value={payableId} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminTextField
          defaultValue={formatPriceInput(maximumInCents)}
          inputMode="decimal"
          label="Valor pago (R$) *"
          name="amount"
          required
        />
        <AdminTextField
          defaultValue={today}
          label="Data do pagamento *"
          name="paidAt"
          required
          type="date"
        />
      </div>
      <AdminTextField
        hint="Comprovante ou referência interna. O registro não transfere dinheiro."
        label="Referência *"
        maxLength={200}
        name="reference"
        required
      />
    </AdminActionForm>
  );
}

export function ProductFinancialPricingForm({
  action,
  productId,
  variationId,
  targetLabel,
  policies,
  rules,
  artistCostInCents,
  savedPolicyId,
  savedScenario,
}: {
  action: FormAction;
  productId?: string;
  variationId?: string;
  targetLabel: string;
  policies: { id: string; code: string; version: number }[];
  rules: {
    id: string;
    kind: "payment_fee" | "tax";
    name: string;
    paymentMethod: string | null;
    applicationScope: "per_item" | "per_order";
  }[];
  artistCostInCents?: number;
  savedPolicyId?: string;
  savedScenario?: {
    paymentMethod: string;
    paymentFeeRuleId: string | null;
    taxRuleId: string | null;
    isDefault: boolean;
  };
}) {
  const paymentRules = rules.filter((rule) => rule.kind === "payment_fee");
  const taxRules = rules.filter((rule) => rule.kind === "tax");
  return (
    <AdminActionForm
      action={action}
      subject={targetLabel}
      submitLabel="Calcular e salvar"
      key={productId ?? variationId}
      savedValues={JSON.stringify([
        artistCostInCents,
        savedPolicyId,
        savedScenario,
      ])}
    >
      <input name="productId" type="hidden" value={productId ?? ""} />
      <input name="variationId" type="hidden" value={variationId ?? ""} />
      <div>
        <p className="eyebrow">Precificação e repasses</p>
        <h3 className="mt-2 font-display text-2xl text-brand">{targetLabel}</h3>
        <p className="mt-2 text-sm leading-6 text-muted">
          O preço da mercadoria inclui 60% de acréscimo sobre a base. Do preço
          final, o artista recebe 60%. Os encargos reduzem somente os 20% de
          cada gestora. O frete é cobrado à parte.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminTextField
          defaultValue={formatPriceInput(artistCostInCents ?? null)}
          inputMode="decimal"
          label="Preço-base da mercadoria (R$) *"
          name="artistCost"
          required
        />
        <AdminSelectField
          defaultValue={
            policies.some((policy) => policy.id === savedPolicyId)
              ? savedPolicyId
              : ""
          }
          label="Política aprovada *"
          name="policyId"
          required
        >
          <option value="">Selecione</option>
          {policies.map((policy) => (
            <option key={policy.id} value={policy.id}>
              {policy.code} · v{policy.version}
            </option>
          ))}
        </AdminSelectField>
        <AdminTextField
          defaultValue={savedScenario?.paymentMethod ?? "pix"}
          label="Modalidade do cenário *"
          maxLength={60}
          name="paymentMethod"
          required
        />
        <AdminSelectField
          defaultValue={
            paymentRules.some(
              (rule) =>
                rule.id === savedScenario?.paymentFeeRuleId &&
                rule.applicationScope === "per_item",
            )
              ? (savedScenario?.paymentFeeRuleId ?? "")
              : ""
          }
          label="Taxa de pagamento aprovada"
          name="paymentFeeRuleId"
        >
          <option value="">Pendente</option>
          {paymentRules.map((rule) => (
            <option
              disabled={rule.applicationScope !== "per_item"}
              key={rule.id}
              value={rule.id}
            >
              {rule.name}
              {rule.applicationScope === "per_order"
                ? " — somente por pedido"
                : ""}
            </option>
          ))}
        </AdminSelectField>
        <AdminSelectField
          defaultValue={
            taxRules.some(
              (rule) =>
                rule.id === savedScenario?.taxRuleId &&
                rule.applicationScope === "per_item",
            )
              ? (savedScenario?.taxRuleId ?? "")
              : ""
          }
          label="Regra tributária aprovada"
          name="taxRuleId"
        >
          <option value="">Pendente</option>
          {taxRules.map((rule) => (
            <option
              disabled={rule.applicationScope !== "per_item"}
              key={rule.id}
              value={rule.id}
            >
              {rule.name}
              {rule.applicationScope === "per_order"
                ? " — somente por pedido"
                : ""}
            </option>
          ))}
        </AdminSelectField>
      </div>
      <AdminCheckboxField
        defaultChecked={savedScenario?.isDefault}
        hint="Somente um cenário padrão poderá definir o preço exibido no catálogo. A validação final é uma ação separada."
        label="Usar como cenário padrão"
        name="isDefault"
      />
    </AdminActionForm>
  );
}

function ValueCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-brand/10 bg-background p-4 text-sm">
      <span className="text-muted">{label}</span>
      <strong className="mt-1 block text-brand">{value}</strong>
    </div>
  );
}
