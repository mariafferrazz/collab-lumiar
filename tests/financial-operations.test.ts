import assert from "node:assert/strict";
import test from "node:test";

import { reconciliationStatusForPayment } from "@/lib/financial/operations-calculation";
import {
  validateFinancialPayoutInput,
  validateFinancialReconciliationInput,
} from "@/lib/financial/operations-validation";

const snapshotId = "112d5bb0-8356-4f06-9747-7c927b285fab";
const payableId = "316f12ad-e4d5-4576-9e2f-3ba387135dea";
const idempotencyKey = "00000000-0000-4000-8000-000000000099";

function statusInput() {
  return {
    normalizedStatus: "approved" as const,
    moneyReleaseStatus: "released",
    actualPaymentFeeInCents: 320,
    actualTaxInCents: 0,
    netReceivedInCents: 14_680,
    refundedAmountInCents: 0,
    transactionAmountInCents: 15_000,
  };
}

test("aprovação não é confundida com recebimento ou disponibilidade", () => {
  assert.equal(
    reconciliationStatusForPayment({
      ...statusInput(),
      moneyReleaseStatus: "pending",
    }),
    "pending",
  );
  assert.equal(
    reconciliationStatusForPayment({
      ...statusInput(),
      actualTaxInCents: null,
    }),
    "pending",
  );
  assert.equal(reconciliationStatusForPayment(statusInput()), "reconciled");
});

test("reembolso e contestação bloqueiam ou revertem obrigações", () => {
  assert.equal(
    reconciliationStatusForPayment({
      ...statusInput(),
      normalizedStatus: "refunded",
      refundedAmountInCents: 15_000,
    }),
    "reversed",
  );
  assert.equal(
    reconciliationStatusForPayment({
      ...statusInput(),
      normalizedStatus: "refunded",
      refundedAmountInCents: 1_000,
    }),
    "review_required",
  );
  assert.equal(
    reconciliationStatusForPayment({
      ...statusInput(),
      normalizedStatus: "disputed",
    }),
    "blocked",
  );
});

test("conciliação exige valores efetivos, aceitando tributo zero explícito", () => {
  const valid = validateFinancialReconciliationInput({
    snapshotId,
    idempotencyKey,
    actualPaymentFee: "3,20",
    actualTax: "0,00",
    netReceived: "146,80",
    confirmedAt: "2026-11-27T10:00:00.000Z",
    reference: "extrato-local-1",
  });
  assert.equal(valid.success, true);
  if (valid.success) assert.equal(valid.data.actualTaxInCents, 0);
  assert.equal(
    validateFinancialReconciliationInput({
      snapshotId,
      idempotencyKey,
      actualPaymentFee: "3,20",
      actualTax: "",
      netReceived: "146,80",
      confirmedAt: "2026-11-27T10:00:00.000Z",
      reference: "extrato-local-1",
    }).success,
    false,
  );
});

test("registro de repasse exige valor positivo e chave idempotente", () => {
  assert.equal(
    validateFinancialPayoutInput({
      payableId,
      idempotencyKey,
      amount: "100,00",
      paidAt: "2026-11-27",
      reference: "comprovante-local-1",
    }).success,
    true,
  );
  assert.equal(
    validateFinancialPayoutInput({
      payableId,
      idempotencyKey: "inválida",
      amount: "0,00",
      paidAt: "2026-11-27",
      reference: "x",
    }).success,
    false,
  );
});
