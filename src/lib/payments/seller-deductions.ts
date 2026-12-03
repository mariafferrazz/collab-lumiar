import type { MercadoPagoSellerDeductions } from "@/lib/payments/types";

type AnyRecord = Record<string, unknown>;
const feeKinds = new Set([
  "fee",
  "mercadopago_fee",
  "financing_fee",
  "financing",
  "application_fee",
  "marketplace_fee",
]);
const withholdingKinds = new Set([
  "tax",
  "withholding",
  "tax_withholding",
  "tax_withdholding",
]);

function record(value: unknown): AnyRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as AnyRecord)
    : null;
}

function cents(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return null;
  const converted = Math.round(value * 100);
  return Number.isSafeInteger(converted) &&
    Math.abs(converted / 100 - value) < 1e-9
    ? converted
    : null;
}

interface Source {
  fees: number[];
  withholdings: number[];
  needsReview: boolean;
}

function deductionsFrom(
  value: unknown,
  source: "fee_details" | "charges_details" | "taxes",
  collectorId: string,
): Source {
  const result: Source = { fees: [], withholdings: [], needsReview: false };
  if (value === undefined || value === null) return result;
  if (!Array.isArray(value)) return { ...result, needsReview: true };
  const unique = new Map<string, string>();
  for (const raw of value) {
    const line = record(raw);
    if (!line) {
      result.needsReview = true;
      continue;
    }
    const payer = line.fee_payer ?? record(line.accounts)?.from;
    if (payer === "payer" || payer === "buyer") continue;
    const type = typeof line.type === "string" ? line.type.toLowerCase() : "";
    const name = typeof line.name === "string" ? line.name.toLowerCase() : "";
    // Some freight lines are listed under the generic fee type.
    if (
      [type, name].some(
        (kind) => kind === "shipping" || kind === "shipping_fee",
      )
    )
      continue;
    const withholding =
      withholdingKinds.has(type) || withholdingKinds.has(name);
    const fee =
      !withholding &&
      source !== "taxes" &&
      (feeKinds.has(type) || feeKinds.has(name));
    const amountDetails = record(line.amounts);
    const amount = cents(amountDetails?.original ?? line.amount);
    const refund = cents(amountDetails?.refunded ?? 0);
    if (
      (payer !== "collector" &&
        payer !== "seller" &&
        String(payer) !== collectorId) ||
      (!fee && !withholding) ||
      amount === null ||
      refund === null ||
      refund > amount
    ) {
      result.needsReview = true;
      continue;
    }
    const net = amount - refund;
    const identity =
      typeof line.id === "string" || typeof line.id === "number"
        ? String(line.id)
        : null;
    const fingerprint = [fee ? "fee" : "tax", type, net].join(":");
    const key = identity ?? fingerprint;
    const previous = unique.get(key);
    if (previous !== undefined) {
      // Unidentified identical lines could be separate charges. Require the statement.
      if (!identity || previous !== fingerprint) result.needsReview = true;
      continue;
    }
    unique.set(key, fingerprint);
    (fee ? result.fees : result.withholdings).push(net);
  }
  return result;
}

function sameCategory(lists: number[][]) {
  const totals = lists
    .filter((list) => list.length > 0)
    .map((list) => list.reduce((sum, amount) => sum + amount, 0));
  const total = totals[0] ?? null;
  const needsReview =
    total !== null &&
    (!Number.isSafeInteger(total) || totals.some((other) => other !== total));
  return { total: needsReview ? null : total, needsReview };
}

export function readMercadoPagoSellerDeductions(
  payment: AnyRecord,
  collectorId: string,
): MercadoPagoSellerDeductions {
  const feeDetails = deductionsFrom(
    payment.fee_details,
    "fee_details",
    collectorId,
  );
  const chargeDetails = deductionsFrom(
    payment.charges_details,
    "charges_details",
    collectorId,
  );
  const taxDetails = deductionsFrom(payment.taxes, "taxes", collectorId);
  const fees = sameCategory([feeDetails.fees, chargeDetails.fees]);
  const tax = sameCategory([
    feeDetails.withholdings,
    chargeDetails.withholdings,
    taxDetails.withholdings,
  ]);
  const refundValue =
    payment.transaction_amount_refunded ?? payment.amount_refunded;
  const refund = cents(refundValue);
  const alternateRefund = cents(payment.amount_refunded);
  const refundMismatch =
    (refundValue != null && refund === null) ||
    (payment.transaction_amount_refunded != null &&
      alternateRefund !== null &&
      refund !== alternateRefund);
  const needsReview =
    feeDetails.needsReview ||
    chargeDetails.needsReview ||
    taxDetails.needsReview ||
    fees.needsReview ||
    tax.needsReview ||
    refundMismatch;

  return {
    paymentFeeInCents: needsReview ? null : fees.total,
    withholdingInCents: needsReview ? null : tax.total,
    refundedAmountInCents:
      Math.max(refund ?? 0, alternateRefund ?? 0) ||
      (refund ?? alternateRefund),
    needsReview,
  };
}
