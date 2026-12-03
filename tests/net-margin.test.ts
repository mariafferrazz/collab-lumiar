import assert from "node:assert/strict";
import test from "node:test";
import { calculateFixedMarginPrice } from "@/lib/financial/calculation";
import { calculateNetMargin } from "@/lib/financial/operations-calculation";
import { validateFinancialReconciliationInput } from "@/lib/financial/operations-validation";
import { readMercadoPagoSellerDeductions } from "@/lib/payments/seller-deductions";

const margin = {
  commercialAdditionInCents: 4_000,
  transactionAmountInCents: 15_000,
  paymentFeeInCents: 300,
  withholdingInCents: 60,
  additionalTaxInCents: 40,
  operatingExpenseInCents: 99,
  netReceivedInCents: 14_640,
  refundedAmountInCents: 0,
};

test("preço fixo preserva a margem bruta e mantém tributo ausente pendente", () => {
  assert.deepEqual(
    calculateFixedMarginPrice(10_000, [
      {
        id: "fixture",
        kind: "payment_fee",
        percentageBasisPoints: 200,
        fixedAmountInCents: 10,
        incidenceBase: "final_merchandise",
        applicationScope: "per_item",
      },
    ]),
    {
      finalMerchandisePriceInCents: 14_000,
      paymentFeeInCents: 290,
      taxInCents: null,
      calculationResidualInCents: 0,
    },
  );
});

test("divide somente a margem após encargos, com líquido apenas para conferência", () => {
  assert.deepEqual(calculateNetMargin(margin), {
    marginInCents: 3501,
    partyShareInCents: 1750,
    residualInCents: 1,
  });
  assert.deepEqual(
    calculateNetMargin({ ...margin, operatingExpenseInCents: 4_000 }),
    { reason: "INSUFFICIENT_MARGIN" },
  );
  assert.deepEqual(
    calculateNetMargin({ ...margin, netReceivedInCents: 14_641 }),
    { reason: "NET_MISMATCH" },
  );
  assert.deepEqual(
    calculateNetMargin({ ...margin, refundedAmountInCents: 100 }),
    { reason: "REFUND" },
  );
});

test("classifica somente os débitos do recebedor e deduplica as fontes do Mercado Pago", () => {
  const fee = {
    id: "fee",
    type: "fee",
    accounts: { from: "collector" },
    amounts: { original: 3.5, refunded: 0.5 },
  };
  const tax = {
    id: "tax",
    type: "tax",
    accounts: { from: "777" },
    amounts: { original: 0.6 },
  };
  const equivalent = {
    type: "mercadopago_fee",
    fee_payer: "collector",
    amount: 3,
  };
  const payment = {
    fee_details: [
      equivalent,
      { type: "financing_fee", fee_payer: "payer", amount: 12 },
    ],
    charges_details: [
      fee,
      fee,
      tax,
      { type: "fee", name: "shipping_fee", fee_payer: "collector", amount: 10 },
    ],
    taxes: [{ type: "tax", fee_payer: "collector", amount: 0.6 }],
    transaction_amount_refunded: 0,
  };
  assert.deepEqual(readMercadoPagoSellerDeductions(payment, "777"), {
    paymentFeeInCents: 300,
    withholdingInCents: 60,
    refundedAmountInCents: 0,
    needsReview: false,
  });
  assert.equal(
    readMercadoPagoSellerDeductions({ transaction_amount_refunded: 5 }, "777")
      .refundedAmountInCents,
    500,
  );
  assert.equal(
    readMercadoPagoSellerDeductions(
      { fee_details: [equivalent, equivalent] },
      "777",
    ).needsReview,
    true,
  );
  assert.equal(
    readMercadoPagoSellerDeductions(
      {
        ...payment,
        fee_details: [{ ...equivalent, amount: 22 }],
      },
      "777",
    ).needsReview,
    true,
  );
  assert.equal(
    readMercadoPagoSellerDeductions(
      { taxes: [{ type: "tax", amount: 2 }] },
      "777",
    ).needsReview,
    true,
  );
  assert.equal(
    readMercadoPagoSellerDeductions({}, "777").withholdingInCents,
    null,
  );
});

test("conciliação exige referência fiscal e valores explícitos na regra nova", () => {
  const validated = validateFinancialReconciliationInput({
    snapshotId: "10000000-0000-4000-8000-000000000001",
    idempotencyKey: "10000000-0000-4000-8000-000000000002",
    reference: "extrato-fixture",
    actualPaymentFee: "3,00",
    actualTax: "",
    netReceived: "146,40",
    withholding: "0,60",
    operatingExpense: "",
    fiscalReference: "",
    confirmedAt: "2026-12-02T10:00:00.000Z",
  });
  assert.equal(validated.success, false);
  if (!validated.success) {
    assert.ok(validated.fieldErrors.actualTax);
    assert.ok(validated.fieldErrors.operatingExpense);
    assert.ok(validated.fieldErrors.fiscalReference);
  }
});
