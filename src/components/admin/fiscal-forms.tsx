"use client";

import {
  AdminActionForm,
  AdminCheckboxField,
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/admin-form";
import type { AdminActionState } from "@/lib/admin/types";

type FormAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

type FiscalSettingsValues = {
  legalName: string | null;
  tradeName: string | null;
  cnpj: string | null;
  stateRegistration: string | null;
  municipalRegistration: string | null;
  postalCode: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  stateCode: string | null;
  taxRegimeCode: string | null;
  taxRegimeDescription: string | null;
  defaultOperationNature: string | null;
  issuerProvider: string | null;
  issuerEnvironment: "disabled" | "homologation" | "production";
  status: "incomplete" | "pending_accounting_validation" | "validated";
};

export function FiscalSettingsForm({
  action,
  settings,
}: {
  action: FormAction;
  settings: FiscalSettingsValues | null;
}) {
  return (
    <AdminActionForm
      action={action}
      savedValues={JSON.stringify(settings)}
      submitLabel="Salvar configuração fiscal"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminTextField
          defaultValue={settings?.legalName ?? ""}
          label="Razão social"
          maxLength={200}
          name="legalName"
        />
        <AdminTextField
          defaultValue={settings?.tradeName ?? ""}
          label="Nome fantasia"
          maxLength={200}
          name="tradeName"
        />
        <AdminTextField
          defaultValue={settings?.cnpj ?? ""}
          hint="Somente dados confirmados. O sistema não gera CNPJ."
          inputMode="numeric"
          label="CNPJ"
          name="cnpj"
        />
        <AdminTextField
          defaultValue={settings?.stateRegistration ?? ""}
          label="Inscrição estadual"
          maxLength={40}
          name="stateRegistration"
        />
        <AdminTextField
          defaultValue={settings?.municipalRegistration ?? ""}
          label="Inscrição municipal"
          maxLength={40}
          name="municipalRegistration"
        />
        <AdminTextField
          defaultValue={settings?.postalCode ?? ""}
          inputMode="numeric"
          label="CEP fiscal"
          name="postalCode"
        />
        <AdminTextField
          defaultValue={settings?.street ?? ""}
          label="Logradouro"
          maxLength={200}
          name="street"
        />
        <AdminTextField
          defaultValue={settings?.number ?? ""}
          label="Número"
          maxLength={30}
          name="number"
        />
        <AdminTextField
          defaultValue={settings?.complement ?? ""}
          label="Complemento"
          maxLength={120}
          name="complement"
        />
        <AdminTextField
          defaultValue={settings?.neighborhood ?? ""}
          label="Bairro"
          maxLength={120}
          name="neighborhood"
        />
        <AdminTextField
          defaultValue={settings?.city ?? ""}
          label="Município"
          maxLength={120}
          name="city"
        />
        <AdminTextField
          defaultValue={settings?.stateCode ?? ""}
          label="UF"
          maxLength={2}
          name="stateCode"
        />
        <AdminTextField
          defaultValue={settings?.taxRegimeCode ?? ""}
          hint="Código informado pela contabilidade."
          label="Código do regime tributário"
          maxLength={40}
          name="taxRegimeCode"
        />
        <AdminTextField
          defaultValue={settings?.taxRegimeDescription ?? ""}
          label="Descrição do regime tributário"
          maxLength={200}
          name="taxRegimeDescription"
        />
        <AdminTextField
          defaultValue={settings?.defaultOperationNature ?? ""}
          label="Natureza padrão da operação"
          maxLength={200}
          name="defaultOperationNature"
        />
        <AdminTextField
          defaultValue={settings?.issuerProvider ?? ""}
          hint="Deixe vazio enquanto nenhum fornecedor estiver escolhido."
          label="Emissor fiscal"
          maxLength={80}
          name="issuerProvider"
        />
        <AdminSelectField
          defaultValue={settings?.issuerEnvironment ?? "disabled"}
          label="Ambiente do emissor"
          name="issuerEnvironment"
        >
          <option value="disabled">Desativado</option>
          <option value="homologation">Homologação</option>
          <option value="production">Produção (ainda sem ativação)</option>
        </AdminSelectField>
      </div>
      <AdminCheckboxField
        defaultChecked={settings?.status === "pending_accounting_validation"}
        hint="A marcação apenas registra a pendência; não aprova regime, operação ou emissão."
        label="Marcar para validação contábil"
        name="requestAccountingValidation"
      />
    </AdminActionForm>
  );
}

export function FiscalSettingsReviewForm({
  action,
  revision,
}: {
  action: FormAction;
  revision: string;
}) {
  return (
    <AdminActionForm action={action} submitLabel="Registrar decisão contábil">
      <input name="revision" type="hidden" value={revision} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminSelectField
          label="Decisão do contador *"
          name="decision"
          required
        >
          <option value="">Selecione</option>
          <option value="approved">Aprovada</option>
          <option value="rejected">Rejeitada</option>
        </AdminSelectField>
        <AdminTextField
          label="Responsável contábil *"
          name="accountant"
          maxLength={160}
          required
        />
        <AdminTextField
          label="Data da análise contábil *"
          name="reviewedOn"
          type="date"
          required
        />
        <AdminTextField
          label="Referência do parecer *"
          name="reference"
          maxLength={200}
          hint="Informe o identificador da evidência mantida pela contabilidade."
          required
        />
      </div>
    </AdminActionForm>
  );
}

export function ProductFiscalProfileForm({
  action,
  product,
}: {
  action: FormAction;
  product: {
    id: string;
    ncm: string | null;
    cest: string | null;
    originCode: string | null;
    defaultCfop: string | null;
    commercialUnit: string | null;
    additionalInformation: string | null;
    fiscalStatus:
      | "incomplete"
      | "pending_accounting_validation"
      | "validated"
      | null;
  };
}) {
  return (
    <AdminActionForm
      action={action}
      key={product.id}
      savedValues={JSON.stringify(product)}
      submitLabel="Salvar classificação"
    >
      <input name="productId" type="hidden" value={product.id} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <AdminTextField
          defaultValue={product.ncm ?? ""}
          hint="8 dígitos, conforme validação profissional."
          inputMode="numeric"
          label="NCM"
          name="ncm"
        />
        <AdminTextField
          defaultValue={product.cest ?? ""}
          hint="Opcional quando não aplicável."
          inputMode="numeric"
          label="CEST"
          name="cest"
        />
        <AdminTextField
          defaultValue={product.originCode ?? ""}
          label="Origem"
          maxLength={2}
          name="originCode"
        />
        <AdminTextField
          defaultValue={product.defaultCfop ?? ""}
          hint="Não é calculado automaticamente."
          inputMode="numeric"
          label="CFOP padrão"
          name="defaultCfop"
        />
        <AdminTextField
          defaultValue={product.commercialUnit ?? ""}
          label="Unidade comercial"
          maxLength={10}
          name="commercialUnit"
        />
      </div>
      <AdminTextareaField
        defaultValue={product.additionalInformation}
        hint="Somente instruções confirmadas pelo contador ou emissor escolhido."
        label="Informações fiscais adicionais"
        name="additionalInformation"
        rows={3}
      />
      <AdminCheckboxField
        defaultChecked={
          product.fiscalStatus === "pending_accounting_validation"
        }
        label="Marcar para validação contábil"
        name="requestAccountingValidation"
      />
    </AdminActionForm>
  );
}

export function FiscalDocumentDraftForm({
  action,
  idempotencyKey,
  orders,
}: {
  action: FormAction;
  idempotencyKey: string;
  orders: { id: string; label: string }[];
}) {
  return (
    <AdminActionForm action={action} submitLabel="Preparar rascunho fiscal">
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminSelectField label="Pedido pago" name="orderId" required>
          <option value="">Selecione</option>
          {orders.map((order) => (
            <option key={order.id} value={order.id}>
              {order.label}
            </option>
          ))}
        </AdminSelectField>
        <AdminSelectField
          label="Tipo de documento"
          name="documentType"
          required
        >
          <option value="nfe">NF-e</option>
          <option value="nfce">NFC-e</option>
          <option value="nfse">NFS-e</option>
          <option value="other">Outro, após definição contábil</option>
        </AdminSelectField>
      </div>
      <p className="text-xs leading-5 text-muted">
        Esta ação cria somente um rascunho interno. Não gera XML, chave,
        protocolo, DANFE ou comunicação com a SEFAZ.
      </p>
    </AdminActionForm>
  );
}
