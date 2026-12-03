import type { FiscalDocumentType, FiscalIssuerEnvironment } from "@/db/schema";
import type { AdminFieldErrors } from "@/lib/admin/types";
import { type AdminValidationResult, isUuid } from "@/lib/admin/validation";

const DIGITS_AND_SEPARATORS = /^[0-9./\s-]*$/u;

export interface FiscalSettingsInput {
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
  issuerEnvironment: FiscalIssuerEnvironment;
  status: "incomplete" | "pending_accounting_validation";
}

export interface ProductFiscalProfileInput {
  productId: string;
  ncm: string | null;
  cest: string | null;
  originCode: string | null;
  defaultCfop: string | null;
  commercialUnit: string | null;
  additionalInformation: string | null;
  status: "incomplete" | "pending_accounting_validation";
}

export interface FiscalDocumentDraftInput {
  orderId: string;
  documentType: FiscalDocumentType;
  idempotencyKey: string;
}

function optionalText(value: unknown, maximum: number): string | null {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized ? normalized.slice(0, maximum + 1) : null;
}

function optionalDigits(value: unknown): string | null | "invalid" {
  const text = optionalText(value, 40);
  if (!text) return null;
  if (!DIGITS_AND_SEPARATORS.test(text)) return "invalid";
  return text.replace(/\D/gu, "");
}

function addError(
  errors: AdminFieldErrors,
  field: string,
  message: string,
): void {
  errors[field] = [...(errors[field] ?? []), message];
}

function finish<T>(
  errors: AdminFieldErrors,
  data: T,
): AdminValidationResult<T> {
  return Object.keys(errors).length
    ? {
        success: false,
        message: "Revise os campos fiscais indicados.",
        fieldErrors: errors,
      }
    : { success: true, data };
}

function checkLength(
  errors: AdminFieldErrors,
  field: string,
  value: string | null,
  maximum: number,
): void {
  if (value && value.length > maximum) {
    addError(errors, field, `Use no máximo ${maximum} caracteres.`);
  }
}

export type FiscalSettingsReviewInput = {
  revision: string;
  decision: "approved" | "rejected";
  accountant: string;
  reviewedOn: string;
  reference: string;
};

export function validateFiscalSettingsReviewInput(
  input: Record<string, unknown>,
): AdminValidationResult<FiscalSettingsReviewInput> {
  const errors: AdminFieldErrors = {};
  const revision = optionalText(input.revision, 64) ?? "";
  const accountant = optionalText(input.accountant, 160) ?? "";
  const reviewedOn = optionalText(input.reviewedOn, 10) ?? "";
  const reference = optionalText(input.reference, 200) ?? "";
  const decision = input.decision;
  const day = new Date(`${reviewedOn}T00:00:00.000Z`);
  const today = new Intl.DateTimeFormat("sv-SE", {
    dateStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date());

  if (!/^[a-f0-9]{64}$/u.test(revision))
    addError(errors, "revision", "Recarregue a configuração fiscal.");
  if (decision !== "approved" && decision !== "rejected") {
    addError(errors, "decision", "Selecione uma decisão contábil.");
  }
  if (accountant.length < 3 || accountant.length > 160) {
    addError(errors, "accountant", "Informe o responsável contábil.");
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(reviewedOn) ||
    Number.isNaN(day.getTime()) ||
    day.toISOString().slice(0, 10) !== reviewedOn ||
    reviewedOn > today
  ) {
    addError(
      errors,
      "reviewedOn",
      "Informe a data válida da análise contábil.",
    );
  }
  if (reference.length < 3 || reference.length > 200) {
    addError(errors, "reference", "Informe a referência do parecer contábil.");
  }
  return finish(errors, {
    revision,
    decision: decision === "approved" ? "approved" : "rejected",
    accountant,
    reviewedOn,
    reference,
  });
}

export function validateFiscalSettingsInput(input: {
  legalName?: unknown;
  tradeName?: unknown;
  cnpj?: unknown;
  stateRegistration?: unknown;
  municipalRegistration?: unknown;
  postalCode?: unknown;
  street?: unknown;
  number?: unknown;
  complement?: unknown;
  neighborhood?: unknown;
  city?: unknown;
  stateCode?: unknown;
  taxRegimeCode?: unknown;
  taxRegimeDescription?: unknown;
  defaultOperationNature?: unknown;
  issuerProvider?: unknown;
  issuerEnvironment?: unknown;
  requestAccountingValidation?: unknown;
}): AdminValidationResult<FiscalSettingsInput> {
  const errors: AdminFieldErrors = {};
  const legalName = optionalText(input.legalName, 200);
  const tradeName = optionalText(input.tradeName, 200);
  const rawCnpj = optionalDigits(input.cnpj);
  const cnpj = rawCnpj === "invalid" ? null : rawCnpj;
  const stateRegistration = optionalText(input.stateRegistration, 40);
  const municipalRegistration = optionalText(input.municipalRegistration, 40);
  const rawPostalCode = optionalDigits(input.postalCode);
  const postalCode = rawPostalCode === "invalid" ? null : rawPostalCode;
  const street = optionalText(input.street, 200);
  const number = optionalText(input.number, 30);
  const complement = optionalText(input.complement, 120);
  const neighborhood = optionalText(input.neighborhood, 120);
  const city = optionalText(input.city, 120);
  const stateCode = optionalText(input.stateCode, 2)?.toUpperCase() ?? null;
  const taxRegimeCode = optionalText(input.taxRegimeCode, 40);
  const taxRegimeDescription = optionalText(input.taxRegimeDescription, 200);
  const defaultOperationNature = optionalText(
    input.defaultOperationNature,
    200,
  );
  const issuerProvider = optionalText(input.issuerProvider, 80);
  const allowedEnvironments = new Set<FiscalIssuerEnvironment>([
    "disabled",
    "homologation",
    "production",
  ]);
  const issuerEnvironment = allowedEnvironments.has(
    input.issuerEnvironment as FiscalIssuerEnvironment,
  )
    ? (input.issuerEnvironment as FiscalIssuerEnvironment)
    : "disabled";

  for (const [field, value, maximum] of [
    ["legalName", legalName, 200],
    ["tradeName", tradeName, 200],
    ["stateRegistration", stateRegistration, 40],
    ["municipalRegistration", municipalRegistration, 40],
    ["street", street, 200],
    ["number", number, 30],
    ["complement", complement, 120],
    ["neighborhood", neighborhood, 120],
    ["city", city, 120],
    ["taxRegimeCode", taxRegimeCode, 40],
    ["taxRegimeDescription", taxRegimeDescription, 200],
    ["defaultOperationNature", defaultOperationNature, 200],
    ["issuerProvider", issuerProvider, 80],
  ] as const) {
    checkLength(errors, field, value, maximum);
  }
  if (rawCnpj === "invalid" || (cnpj && cnpj.length !== 14)) {
    addError(errors, "cnpj", "Informe 14 dígitos, sem inventar um CNPJ.");
  }
  if (rawPostalCode === "invalid" || (postalCode && postalCode.length !== 8)) {
    addError(errors, "postalCode", "Informe um CEP com 8 dígitos.");
  }
  if (stateCode && !/^[A-Z]{2}$/u.test(stateCode)) {
    addError(errors, "stateCode", "Informe a sigla da UF com duas letras.");
  }
  if (
    !allowedEnvironments.has(input.issuerEnvironment as FiscalIssuerEnvironment)
  ) {
    addError(
      errors,
      "issuerEnvironment",
      "Selecione um ambiente fiscal válido.",
    );
  }

  return finish(errors, {
    legalName,
    tradeName,
    cnpj,
    stateRegistration,
    municipalRegistration,
    postalCode,
    street,
    number,
    complement,
    neighborhood,
    city,
    stateCode,
    taxRegimeCode,
    taxRegimeDescription,
    defaultOperationNature,
    issuerProvider,
    issuerEnvironment,
    status:
      input.requestAccountingValidation === true ||
      input.requestAccountingValidation === "on"
        ? "pending_accounting_validation"
        : "incomplete",
  });
}

export function validateProductFiscalProfileInput(input: {
  productId?: unknown;
  ncm?: unknown;
  cest?: unknown;
  originCode?: unknown;
  defaultCfop?: unknown;
  commercialUnit?: unknown;
  additionalInformation?: unknown;
  requestAccountingValidation?: unknown;
}): AdminValidationResult<ProductFiscalProfileInput> {
  const errors: AdminFieldErrors = {};
  const productId = optionalText(input.productId, 36) ?? "";
  const parsedNcm = optionalDigits(input.ncm);
  const parsedCest = optionalDigits(input.cest);
  const parsedCfop = optionalDigits(input.defaultCfop);
  const ncm = parsedNcm === "invalid" ? null : parsedNcm;
  const cest = parsedCest === "invalid" ? null : parsedCest;
  const defaultCfop = parsedCfop === "invalid" ? null : parsedCfop;
  const originCode = optionalText(input.originCode, 2)?.toUpperCase() ?? null;
  const commercialUnit =
    optionalText(input.commercialUnit, 10)?.toUpperCase() ?? null;
  const additionalInformation = optionalText(input.additionalInformation, 2000);

  if (!isUuid(productId)) addError(errors, "productId", "Produto inválido.");
  if (parsedNcm === "invalid" || (ncm && ncm.length !== 8)) {
    addError(errors, "ncm", "NCM deve conter exatamente 8 dígitos.");
  }
  if (parsedCest === "invalid" || (cest && cest.length !== 7)) {
    addError(errors, "cest", "CEST deve conter exatamente 7 dígitos.");
  }
  if (originCode && !/^[A-Z0-9]{1,2}$/u.test(originCode)) {
    addError(errors, "originCode", "Use um código de origem válido.");
  }
  if (parsedCfop === "invalid" || (defaultCfop && defaultCfop.length !== 4)) {
    addError(errors, "defaultCfop", "CFOP deve conter exatamente 4 dígitos.");
  }
  if (commercialUnit && !/^[A-Z0-9]{1,10}$/u.test(commercialUnit)) {
    addError(errors, "commercialUnit", "Use uma unidade comercial válida.");
  }
  checkLength(errors, "additionalInformation", additionalInformation, 2000);

  return finish(errors, {
    productId,
    ncm,
    cest,
    originCode,
    defaultCfop,
    commercialUnit,
    additionalInformation,
    status:
      input.requestAccountingValidation === true ||
      input.requestAccountingValidation === "on"
        ? "pending_accounting_validation"
        : "incomplete",
  });
}

export function validateFiscalDocumentDraftInput(input: {
  orderId?: unknown;
  documentType?: unknown;
  idempotencyKey?: unknown;
}): AdminValidationResult<FiscalDocumentDraftInput> {
  const errors: AdminFieldErrors = {};
  const orderId = optionalText(input.orderId, 36) ?? "";
  const idempotencyKey = optionalText(input.idempotencyKey, 36) ?? "";
  const allowedTypes = new Set<FiscalDocumentType>([
    "nfe",
    "nfce",
    "nfse",
    "other",
  ]);
  const documentType = allowedTypes.has(
    input.documentType as FiscalDocumentType,
  )
    ? (input.documentType as FiscalDocumentType)
    : "other";

  if (!isUuid(orderId)) addError(errors, "orderId", "Pedido inválido.");
  if (!isUuid(idempotencyKey)) {
    addError(errors, "idempotencyKey", "Atualize a página e tente novamente.");
  }
  if (!allowedTypes.has(input.documentType as FiscalDocumentType)) {
    addError(errors, "documentType", "Selecione um tipo de documento válido.");
  }

  return finish(errors, { orderId, documentType, idempotencyKey });
}
