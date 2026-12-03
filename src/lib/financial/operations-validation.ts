import type {
  FinancialOperationalEventKind,
  FinancialReconciliationStatus,
} from "@/db/schema/enums";
import type { AdminFieldErrors } from "@/lib/admin/types";
import { isUuid, parsePriceInCents } from "@/lib/admin/validation";

type Result<T> =
  | { success: true; data: T }
  | { success: false; message: string; fieldErrors: AdminFieldErrors };

export type OperationalFinancialFilters = {
  from: Date | null;
  to: Date | null;
  status: FinancialReconciliationStatus | null;
  orderId: string | null;
  movement: FinancialOperationalEventKind | null;
};

export type FinancialReconciliationInput = {
  snapshotId: string;
  idempotencyKey: string;
  actualPaymentFeeInCents: number;
  actualTaxInCents: number;
  netReceivedInCents: number;
  netMargin?: {
    withholdingInCents: number;
    operatingExpenseInCents: number;
    fiscalReference: string;
  };
  confirmedAt: Date;
  reference: string;
};

export type FinancialPayoutInput = {
  payableId: string;
  idempotencyKey: string;
  amountInCents: number;
  paidAt: Date;
  reference: string;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function date(value: unknown): Date | null {
  const parsed = new Date(text(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function finish<T>(errors: AdminFieldErrors, data: T): Result<T> {
  return Object.keys(errors).length
    ? {
        success: false,
        message: "Revise os campos da conciliação financeira.",
        fieldErrors: errors,
      }
    : { success: true, data };
}

function addError(
  errors: AdminFieldErrors,
  field: string,
  message: string,
): void {
  errors[field] = [...(errors[field] ?? []), message];
}

export function validateFinancialReconciliationInput(
  input: Record<string, unknown>,
): Result<FinancialReconciliationInput> {
  const errors: AdminFieldErrors = {};
  const snapshotId = text(input.snapshotId);
  const idempotencyKey = text(input.idempotencyKey);
  const actualPaymentFeeInCents = parsePriceInCents(input.actualPaymentFee);
  const actualTaxInCents = parsePriceInCents(input.actualTax);
  const netReceivedInCents = parsePriceInCents(input.netReceived);
  const confirmedAt = date(input.confirmedAt);
  const reference = text(input.reference);

  if (!isUuid(snapshotId)) addError(errors, "snapshotId", "Venda inválida.");
  if (!isUuid(idempotencyKey))
    addError(errors, "idempotencyKey", "Chave de operação inválida.");
  if (actualPaymentFeeInCents === null)
    addError(
      errors,
      "actualPaymentFee",
      "Informe a taxa efetiva, inclusive zero.",
    );
  if (actualTaxInCents === null)
    addError(errors, "actualTax", "Informe o tributo efetivo, inclusive zero.");
  if (netReceivedInCents === null)
    addError(errors, "netReceived", "Informe o valor líquido confirmado.");
  if (!confirmedAt)
    addError(errors, "confirmedAt", "Informe a data da confirmação.");
  if (reference.length < 3 || reference.length > 200)
    addError(errors, "reference", "Use uma referência de 3 a 200 caracteres.");

  let netMargin: FinancialReconciliationInput["netMargin"];
  if (
    [input.withholding, input.operatingExpense, input.fiscalReference].some(
      (value) => text(value),
    )
  ) {
    const withholdingInCents = parsePriceInCents(input.withholding);
    const operatingExpenseInCents = parsePriceInCents(input.operatingExpense);
    const fiscalReference = text(input.fiscalReference);
    if (withholdingInCents === null)
      addError(
        errors,
        "withholding",
        "Informe a retenção comprovada, inclusive zero quando confirmado.",
      );
    if (operatingExpenseInCents === null)
      addError(
        errors,
        "operatingExpense",
        "Informe a despesa comprovada, inclusive zero quando confirmado.",
      );
    if (fiscalReference.length < 3 || fiscalReference.length > 200)
      addError(
        errors,
        "fiscalReference",
        "Informe a referência da apuração fiscal completa.",
      );
    if (withholdingInCents !== null && operatingExpenseInCents !== null) {
      netMargin = {
        withholdingInCents,
        operatingExpenseInCents,
        fiscalReference,
      };
    }
  }

  return finish(errors, {
    snapshotId,
    idempotencyKey,
    actualPaymentFeeInCents: actualPaymentFeeInCents ?? 0,
    actualTaxInCents: actualTaxInCents ?? 0,
    netReceivedInCents: netReceivedInCents ?? 0,
    ...(netMargin ? { netMargin } : {}),
    confirmedAt: confirmedAt ?? new Date(0),
    reference,
  });
}

export function validateFinancialPayoutInput(
  input: Record<string, unknown>,
): Result<FinancialPayoutInput> {
  const errors: AdminFieldErrors = {};
  const payableId = text(input.payableId);
  const idempotencyKey = text(input.idempotencyKey);
  const amountInCents = parsePriceInCents(input.amount);
  const paidAt = date(input.paidAt);
  const reference = text(input.reference);

  if (!isUuid(payableId)) addError(errors, "payableId", "Repasse inválido.");
  if (!isUuid(idempotencyKey))
    addError(errors, "idempotencyKey", "Chave de operação inválida.");
  if (amountInCents === null || amountInCents < 1)
    addError(errors, "amount", "Informe um valor positivo.");
  if (!paidAt) addError(errors, "paidAt", "Informe a data do repasse.");
  if (reference.length < 3 || reference.length > 200)
    addError(errors, "reference", "Use uma referência de 3 a 200 caracteres.");

  return finish(errors, {
    payableId,
    idempotencyKey,
    amountInCents: amountInCents ?? 0,
    paidAt: paidAt ?? new Date(0),
    reference,
  });
}

export function parseOperationalFinancialFilters(
  input: Record<string, unknown>,
): OperationalFinancialFilters {
  const statuses = new Set<FinancialReconciliationStatus>([
    "pending",
    "reconciled",
    "review_required",
    "blocked",
    "reversed",
  ]);
  const movements = new Set<FinancialOperationalEventKind>([
    "payment_approved",
    "funds_received",
    "funds_available",
    "payment_fee",
    "tax",
    "refund",
    "chargeback",
    "cancellation",
    "adjustment",
    "reconciliation",
    "payout",
  ]);
  const statusValue = text(input.status) as FinancialReconciliationStatus;
  const movementValue = text(input.movement) as FinancialOperationalEventKind;
  const from = text(input.from) ? date(input.from) : null;
  const toDate = text(input.to) ? date(input.to) : null;
  const to = toDate
    ? new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1)
    : null;
  const orderId = text(input.orderId);
  return {
    from,
    to,
    status: statuses.has(statusValue) ? statusValue : null,
    orderId: isUuid(orderId) ? orderId : null,
    movement: movements.has(movementValue) ? movementValue : null,
  };
}
