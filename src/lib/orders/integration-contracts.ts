export interface ShippingQuoteContract {
  quote(input: {
    orderId: string;
    destinationPostalCode: string;
    items: Array<{
      variationId: string;
      quantity: number;
      packageWeightGrams: number;
      packageHeightCm: number;
      packageWidthCm: number;
      packageLengthCm: number;
    }>;
  }): Promise<{
    quoteReference: string;
    amountInCents: number;
    expiresAt: Date;
  }>;
}

export interface PaymentIntentContract {
  createIntent(input: {
    orderId: string;
    idempotencyKey: string;
    amountInCents: number;
    customerEmail: string;
  }): Promise<{ provider: "mercado_pago"; checkoutReference: string }>;
}

export interface FinancialSaleEventContract {
  registerConfirmedSale(input: {
    orderId: string;
    paymentReference: string;
    paidAt: Date;
  }): Promise<void>;
}
