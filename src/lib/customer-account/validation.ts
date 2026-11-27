import type { CustomerAddressInput } from "@/lib/customer-account/types";

const BRAZILIAN_STATE_CODES = new Set([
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
]);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

interface AddressInputSource {
  label: unknown;
  recipientName: unknown;
  postalCode: unknown;
  street: unknown;
  number: unknown;
  complement: unknown;
  neighborhood: unknown;
  city: unknown;
  stateCode: unknown;
  isDefault: unknown;
}

type ValidationResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      message: string;
      fieldErrors: Record<string, string[]>;
    };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
}

function readRequiredText(
  value: unknown,
  field: string,
  label: string,
  minimum: number,
  maximum: number,
  errors: Record<string, string[]>,
): string {
  const normalized = text(value);
  if (normalized.length < minimum || normalized.length > maximum) {
    errors[field] = [
      `${label} deve ter entre ${minimum} e ${maximum} caracteres.`,
    ];
  }
  return normalized;
}

function checked(value: unknown): boolean {
  return value === true || value === "true" || value === "on" || value === "1";
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function normalizeBrazilianPostalCode(value: unknown): string {
  return text(value).replace(/\D/gu, "");
}

export function validateCustomerProfileInput(input: {
  name: unknown;
}): ValidationResult<{ name: string }> {
  const fieldErrors: Record<string, string[]> = {};
  const name = readRequiredText(
    input.name,
    "name",
    "O nome",
    2,
    160,
    fieldErrors,
  );

  return Object.keys(fieldErrors).length > 0
    ? {
        success: false,
        message: "Revise o nome informado.",
        fieldErrors,
      }
    : { success: true, data: { name } };
}

export function validateCustomerAddressInput(
  input: AddressInputSource,
): ValidationResult<CustomerAddressInput> {
  const fieldErrors: Record<string, string[]> = {};
  const label = readRequiredText(
    input.label,
    "label",
    "A identificação",
    2,
    60,
    fieldErrors,
  );
  const recipientName = readRequiredText(
    input.recipientName,
    "recipientName",
    "O destinatário",
    2,
    160,
    fieldErrors,
  );
  const street = readRequiredText(
    input.street,
    "street",
    "O logradouro",
    2,
    200,
    fieldErrors,
  );
  const number = readRequiredText(
    input.number,
    "number",
    "O número",
    1,
    30,
    fieldErrors,
  );
  const neighborhood = readRequiredText(
    input.neighborhood,
    "neighborhood",
    "O bairro",
    2,
    120,
    fieldErrors,
  );
  const city = readRequiredText(
    input.city,
    "city",
    "A cidade",
    2,
    120,
    fieldErrors,
  );
  const postalCode = normalizeBrazilianPostalCode(input.postalCode);
  if (!/^\d{8}$/u.test(postalCode)) {
    fieldErrors.postalCode = ["Informe um CEP brasileiro com 8 dígitos."];
  }
  const stateCode = text(input.stateCode).toUpperCase();
  if (!BRAZILIAN_STATE_CODES.has(stateCode)) {
    fieldErrors.stateCode = ["Selecione uma UF brasileira válida."];
  }
  const complementText = text(input.complement);
  if (complementText.length > 120) {
    fieldErrors.complement = ["O complemento deve ter até 120 caracteres."];
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      success: false,
      message: "Revise os dados do endereço.",
      fieldErrors,
    };
  }

  return {
    success: true,
    data: {
      label,
      recipientName,
      postalCode,
      street,
      number,
      complement: complementText || null,
      neighborhood,
      city,
      stateCode,
      isDefault: checked(input.isDefault),
    },
  };
}

export function isDeliveryAddressComplete(
  address: Pick<
    CustomerAddressInput,
    | "recipientName"
    | "postalCode"
    | "street"
    | "number"
    | "neighborhood"
    | "city"
    | "stateCode"
  >,
): boolean {
  return (
    address.recipientName.length >= 2 &&
    /^\d{8}$/u.test(address.postalCode) &&
    address.street.length >= 2 &&
    address.number.length >= 1 &&
    address.neighborhood.length >= 2 &&
    address.city.length >= 2 &&
    BRAZILIAN_STATE_CODES.has(address.stateCode)
  );
}
