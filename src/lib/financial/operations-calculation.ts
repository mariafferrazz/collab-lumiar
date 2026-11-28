import type { FinancialReconciliationStatus } from "@/db/schema/enums";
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
