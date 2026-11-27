export interface CustomerProfile {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: string;
}

export interface CustomerAddress {
  id: string;
  label: string;
  recipientName: string;
  postalCode: string;
  street: string;
  number: string;
  complement: string | null;
  neighborhood: string;
  city: string;
  stateCode: string;
  isDefault: boolean;
}

export type CustomerAddressInput = Omit<CustomerAddress, "id">;

export interface DeliveryAddressOption extends CustomerAddress {
  countryCode: "BR";
  deliveryReady: boolean;
}

export interface CustomerAccountActionState {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[]>;
}

export const initialCustomerAccountActionState: CustomerAccountActionState = {
  status: "idle",
};

export class CustomerAccountOperationError extends Error {
  constructor(
    public readonly code:
      | "CONFLICT"
      | "DUPLICATE"
      | "INVALID_INPUT"
      | "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "CustomerAccountOperationError";
  }
}
