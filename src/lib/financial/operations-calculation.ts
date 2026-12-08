import type { FinancialReconciliationStatus } from "@/db/schema/enums";
import { calculateCollabArtistShare } from "@/lib/financial/calculation";
import type { VerifiedMercadoPagoPayment } from "@/lib/payments/types";

export function reconciliationStatusForPayment(input: {
  normalizedStatus: VerifiedMercadoPagoPayment["normalizedStatus"];
  moneyReleaseStatus: string | null;
  actualPaymentFeeInCents: number | null;
  actualTaxInCents: number | null;
  netReceivedInCents: number | null;
  refundedAmountInCents: number | null;
  transactionAmountInCents: number;
}): FinancialReconciliationStatus {
  if (input.normalizedStatus === "disputed") return "blocked";
  if (input.normalizedStatus === "refunded") {
    return input.refundedAmountInCents === input.transactionAmountInCents
      ? "reversed"
      : "review_required";
  }
  if (
    input.normalizedStatus === "cancelled" ||
    input.normalizedStatus === "rejected"
  ) {
    return "reversed";
  }
  if (input.normalizedStatus === "reconciliation_required") {
    return "review_required";
  }
  return input.normalizedStatus === "approved" &&
    input.moneyReleaseStatus === "released" &&
    input.actualPaymentFeeInCents !== null &&
    input.actualTaxInCents !== null &&
    input.netReceivedInCents !== null
    ? "reconciled"
    : "pending";
}

export function calculateNetMargin(input: {
  commercialAdditionInCents: number;
  transactionAmountInCents: number;
  paymentFeeInCents: number;
  withholdingInCents: number;
  additionalTaxInCents: number;
  operatingExpenseInCents: number;
  netReceivedInCents: number;
  refundedAmountInCents: number;
}) {
  if (
    Object.values(input).some(
      (amount) => !Number.isSafeInteger(amount) || amount < 0,
    )
  ) {
    return { reason: "INVALID_AMOUNTS" } as const;
  }
  if (input.refundedAmountInCents > 0) return { reason: "REFUND" } as const;
  const expectedNet =
    input.transactionAmountInCents -
    input.paymentFeeInCents -
    input.withholdingInCents;
  if (expectedNet !== input.netReceivedInCents)
    return { reason: "NET_MISMATCH" } as const;
  const margin =
    input.commercialAdditionInCents -
    input.paymentFeeInCents -
    input.withholdingInCents -
    input.additionalTaxInCents -
    input.operatingExpenseInCents;
  if (!Number.isSafeInteger(margin) || margin < 0)
    return { reason: "INSUFFICIENT_MARGIN" } as const;
  const partyShareInCents = Math.floor(margin / 2);
  return {
    marginInCents: margin,
    partyShareInCents,
    residualInCents: margin - partyShareInCents * 2,
  };
}

export function calculateTikTokNetMargin(input: {
  merchandiseInCents: number;
  settlementInCents: number;
  additionalTaxInCents: number;
  outsideExpensesInCents: number;
}) {
  const {
    merchandiseInCents,
    settlementInCents,
    additionalTaxInCents,
    outsideExpensesInCents,
  } = input;
  if (
    !Number.isSafeInteger(settlementInCents) ||
    [merchandiseInCents, additionalTaxInCents, outsideExpensesInCents].some(
      (amount) => !Number.isSafeInteger(amount) || amount < 0,
    )
  )
    return { reason: "INVALID_AMOUNTS" } as const;
  const artistShareInCents = calculateCollabArtistShare(merchandiseInCents);
  // The settled amount already includes the seller's marketplace deductions.
  // Any amount above the merchandise price remains outside the split.
  const shareableSettlement = Math.min(settlementInCents, merchandiseInCents);
  const margin =
    shareableSettlement -
    artistShareInCents -
    additionalTaxInCents -
    outsideExpensesInCents;
  if (!Number.isSafeInteger(margin) || margin < 0)
    return { reason: "INSUFFICIENT_MARGIN" } as const;
  const partyShareInCents = Math.floor(margin / 2);
  return {
    marginInCents: margin,
    developerShareInCents: partyShareInCents,
    organizerShareInCents: partyShareInCents,
    artistShareInCents,
    settlementSurplusInCents: settlementInCents - shareableSettlement,
    residualInCents: margin - partyShareInCents * 2,
  };
}
