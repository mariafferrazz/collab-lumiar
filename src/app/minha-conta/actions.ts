"use server";

import { revalidatePath } from "next/cache";

import {
  type CustomerAccountActionState,
  CustomerAccountOperationError,
} from "@/lib/customer-account/types";
import {
  isUuid,
  validateCustomerAddressInput,
  validateCustomerProfileInput,
} from "@/lib/customer-account/validation";
import { requireCustomerAccountSession } from "@/lib/server/auth-session";
import { customerAccount } from "@/lib/server/customer-account";

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "");
}

function validationError(result: {
  message: string;
  fieldErrors: Record<string, string[]>;
}): CustomerAccountActionState {
  return {
    status: "error",
    message: result.message,
    fieldErrors: result.fieldErrors,
  };
}

function operationError(error: unknown): CustomerAccountActionState {
  if (error instanceof CustomerAccountOperationError) {
    return { status: "error", message: error.message };
  }
  return {
    status: "error",
    message: "Não foi possível concluir a operação. Tente novamente.",
  };
}

function readAddressInput(formData: FormData) {
  return validateCustomerAddressInput({
    label: formData.get("label"),
    recipientName: formData.get("recipientName"),
    postalCode: formData.get("postalCode"),
    street: formData.get("street"),
    number: formData.get("number"),
    complement: formData.get("complement"),
    neighborhood: formData.get("neighborhood"),
    city: formData.get("city"),
    stateCode: formData.get("stateCode"),
    isDefault: formData.get("isDefault"),
  });
}

function refreshAccount(): void {
  revalidatePath("/minha-conta");
}

export async function updateProfileAction(
  _state: CustomerAccountActionState,
  formData: FormData,
): Promise<CustomerAccountActionState> {
  const session = await requireCustomerAccountSession();
  const result = validateCustomerProfileInput({ name: formData.get("name") });
  if (!result.success) return validationError(result);

  try {
    await customerAccount.updateProfile(session.user.id, result.data);
    refreshAccount();
    return { status: "success", message: "Nome atualizado com sucesso." };
  } catch (error) {
    return operationError(error);
  }
}

export async function createAddressAction(
  _state: CustomerAccountActionState,
  formData: FormData,
): Promise<CustomerAccountActionState> {
  const session = await requireCustomerAccountSession();
  const result = readAddressInput(formData);
  if (!result.success) return validationError(result);

  try {
    await customerAccount.createAddress(session.user.id, result.data);
    refreshAccount();
    return { status: "success", message: "Endereço cadastrado." };
  } catch (error) {
    return operationError(error);
  }
}

export async function updateAddressAction(
  _state: CustomerAccountActionState,
  formData: FormData,
): Promise<CustomerAccountActionState> {
  const session = await requireCustomerAccountSession();
  const addressId = text(formData, "addressId");
  if (!isUuid(addressId)) {
    return { status: "error", message: "Endereço inválido." };
  }
  const result = readAddressInput(formData);
  if (!result.success) return validationError(result);

  try {
    await customerAccount.updateAddress(
      session.user.id,
      addressId,
      result.data,
    );
    refreshAccount();
    return { status: "success", message: "Endereço atualizado." };
  } catch (error) {
    return operationError(error);
  }
}

export async function setDefaultAddressAction(
  _state: CustomerAccountActionState,
  formData: FormData,
): Promise<CustomerAccountActionState> {
  const session = await requireCustomerAccountSession();
  const addressId = text(formData, "addressId");
  if (!isUuid(addressId)) {
    return { status: "error", message: "Endereço inválido." };
  }

  try {
    await customerAccount.setDefaultAddress(session.user.id, addressId);
    refreshAccount();
    return { status: "success", message: "Endereço principal alterado." };
  } catch (error) {
    return operationError(error);
  }
}

export async function deleteAddressAction(
  _state: CustomerAccountActionState,
  formData: FormData,
): Promise<CustomerAccountActionState> {
  const session = await requireCustomerAccountSession();
  const addressId = text(formData, "addressId");
  if (!isUuid(addressId)) {
    return { status: "error", message: "Endereço inválido." };
  }

  try {
    await customerAccount.deleteAddress(session.user.id, addressId);
    refreshAccount();
    return { status: "success", message: "Endereço excluído." };
  } catch (error) {
    return operationError(error);
  }
}
