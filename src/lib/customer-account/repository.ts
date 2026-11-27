import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type * as schema from "@/db/schema";
import { user } from "@/db/schema/auth";
import { customerAddresses } from "@/db/schema/customers";
import {
  CustomerAccountOperationError,
  type CustomerAddress,
  type CustomerAddressInput,
  type CustomerProfile,
  type DeliveryAddressOption,
} from "@/lib/customer-account/types";
import { isDeliveryAddressComplete } from "@/lib/customer-account/validation";

export type CustomerAccountDatabase = PostgresJsDatabase<typeof schema>;
type CustomerAccountTransaction = Parameters<
  Parameters<CustomerAccountDatabase["transaction"]>[0]
>[0];

const addressSelection = {
  id: customerAddresses.id,
  label: customerAddresses.label,
  recipientName: customerAddresses.recipientName,
  postalCode: customerAddresses.postalCode,
  street: customerAddresses.street,
  number: customerAddresses.number,
  complement: customerAddresses.complement,
  neighborhood: customerAddresses.neighborhood,
  city: customerAddresses.city,
  stateCode: customerAddresses.stateCode,
  isDefault: customerAddresses.isDefault,
};

function databaseErrorCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    error.cause !== error
  ) {
    return databaseErrorCode(error.cause);
  }

  return undefined;
}

export function toCustomerAccountOperationError(
  error: unknown,
): CustomerAccountOperationError {
  if (error instanceof CustomerAccountOperationError) return error;

  switch (databaseErrorCode(error)) {
    case "23505":
    case "40001":
    case "40P01":
      return new CustomerAccountOperationError(
        "CONFLICT",
        "Os endereços foram alterados por outra operação. Atualize e tente novamente.",
      );
    case "23503":
    case "23514":
      return new CustomerAccountOperationError(
        "INVALID_INPUT",
        "Os dados não atendem às regras de integridade da conta.",
      );
    default:
      return new CustomerAccountOperationError(
        "INVALID_INPUT",
        "Não foi possível concluir a operação com segurança.",
      );
  }
}

async function lockAddressOwner(
  transaction: CustomerAccountTransaction,
  userId: string,
): Promise<void> {
  await transaction.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`customer-addresses:${userId}`}, 0))`,
  );
  const owners = await transaction
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!owners[0]) {
    throw new CustomerAccountOperationError(
      "NOT_FOUND",
      "A conta autenticada não foi encontrada.",
    );
  }
}

async function findDuplicateAddress(
  transaction: CustomerAccountTransaction,
  userId: string,
  input: CustomerAddressInput,
  excludeId?: string,
): Promise<string | undefined> {
  const rows = await transaction
    .select({ id: customerAddresses.id })
    .from(customerAddresses)
    .where(
      and(
        eq(customerAddresses.userId, userId),
        eq(customerAddresses.label, input.label),
        eq(customerAddresses.recipientName, input.recipientName),
        eq(customerAddresses.postalCode, input.postalCode),
        eq(customerAddresses.street, input.street),
        eq(customerAddresses.number, input.number),
        input.complement === null
          ? isNull(customerAddresses.complement)
          : eq(customerAddresses.complement, input.complement),
        eq(customerAddresses.neighborhood, input.neighborhood),
        eq(customerAddresses.city, input.city),
        eq(customerAddresses.stateCode, input.stateCode),
        excludeId ? ne(customerAddresses.id, excludeId) : undefined,
      ),
    )
    .limit(1);
  return rows[0]?.id;
}

async function expectOwnedAddress(
  transaction: CustomerAccountTransaction,
  userId: string,
  addressId: string,
): Promise<CustomerAddress> {
  const rows = await transaction
    .select(addressSelection)
    .from(customerAddresses)
    .where(
      and(
        eq(customerAddresses.id, addressId),
        eq(customerAddresses.userId, userId),
      ),
    )
    .limit(1);
  const address = rows[0];
  if (!address) {
    throw new CustomerAccountOperationError(
      "NOT_FOUND",
      "Endereço não encontrado.",
    );
  }
  return address;
}

export async function getCustomerProfile(
  database: CustomerAccountDatabase,
  userId: string,
): Promise<CustomerProfile> {
  const rows = await database
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  const profile = rows[0];
  if (!profile) {
    throw new CustomerAccountOperationError(
      "NOT_FOUND",
      "A conta autenticada não foi encontrada.",
    );
  }
  return profile;
}

export async function updateCustomerProfile(
  database: CustomerAccountDatabase,
  userId: string,
  input: { name: string },
): Promise<CustomerProfile> {
  try {
    const rows = await database
      .update(user)
      .set({ name: input.name, updatedAt: new Date() })
      .where(eq(user.id, userId))
      .returning({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role,
      });
    const profile = rows[0];
    if (!profile) {
      throw new CustomerAccountOperationError(
        "NOT_FOUND",
        "A conta autenticada não foi encontrada.",
      );
    }
    return profile;
  } catch (error) {
    throw toCustomerAccountOperationError(error);
  }
}

export async function listCustomerAddresses(
  database: CustomerAccountDatabase,
  userId: string,
): Promise<CustomerAddress[]> {
  return database
    .select(addressSelection)
    .from(customerAddresses)
    .where(eq(customerAddresses.userId, userId))
    .orderBy(
      desc(customerAddresses.isDefault),
      asc(customerAddresses.createdAt),
      asc(customerAddresses.id),
    );
}

export async function createCustomerAddress(
  database: CustomerAccountDatabase,
  userId: string,
  input: CustomerAddressInput,
): Promise<CustomerAddress> {
  try {
    return await database.transaction(async (transaction) => {
      await lockAddressOwner(transaction, userId);
      if (await findDuplicateAddress(transaction, userId, input)) {
        throw new CustomerAccountOperationError(
          "DUPLICATE",
          "Este endereço já está cadastrado.",
        );
      }
      const existing = await transaction
        .select({ id: customerAddresses.id })
        .from(customerAddresses)
        .where(eq(customerAddresses.userId, userId))
        .limit(1);
      const isDefault = input.isDefault || existing.length === 0;
      if (isDefault) {
        await transaction
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(eq(customerAddresses.userId, userId));
      }
      const rows = await transaction
        .insert(customerAddresses)
        .values({
          ...input,
          userId,
          countryCode: "BR",
          isDefault,
        })
        .returning(addressSelection);
      const address = rows[0];
      if (!address) {
        throw new CustomerAccountOperationError(
          "INVALID_INPUT",
          "O endereço não foi criado.",
        );
      }
      return address;
    });
  } catch (error) {
    throw toCustomerAccountOperationError(error);
  }
}

export async function updateCustomerAddress(
  database: CustomerAccountDatabase,
  userId: string,
  addressId: string,
  input: CustomerAddressInput,
): Promise<CustomerAddress> {
  try {
    return await database.transaction(async (transaction) => {
      await lockAddressOwner(transaction, userId);
      const current = await expectOwnedAddress(transaction, userId, addressId);
      if (await findDuplicateAddress(transaction, userId, input, addressId)) {
        throw new CustomerAccountOperationError(
          "DUPLICATE",
          "Este endereço já está cadastrado.",
        );
      }
      if (input.isDefault && !current.isDefault) {
        await transaction
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(eq(customerAddresses.userId, userId));
      }
      const rows = await transaction
        .update(customerAddresses)
        .set({
          ...input,
          isDefault: current.isDefault || input.isDefault,
        })
        .where(
          and(
            eq(customerAddresses.id, addressId),
            eq(customerAddresses.userId, userId),
          ),
        )
        .returning(addressSelection);
      const address = rows[0];
      if (!address) {
        throw new CustomerAccountOperationError(
          "NOT_FOUND",
          "Endereço não encontrado.",
        );
      }
      return address;
    });
  } catch (error) {
    throw toCustomerAccountOperationError(error);
  }
}

export async function setDefaultCustomerAddress(
  database: CustomerAccountDatabase,
  userId: string,
  addressId: string,
): Promise<void> {
  try {
    await database.transaction(async (transaction) => {
      await lockAddressOwner(transaction, userId);
      await expectOwnedAddress(transaction, userId, addressId);
      await transaction
        .update(customerAddresses)
        .set({ isDefault: false })
        .where(eq(customerAddresses.userId, userId));
      await transaction
        .update(customerAddresses)
        .set({ isDefault: true })
        .where(
          and(
            eq(customerAddresses.id, addressId),
            eq(customerAddresses.userId, userId),
          ),
        );
    });
  } catch (error) {
    throw toCustomerAccountOperationError(error);
  }
}

export async function deleteCustomerAddress(
  database: CustomerAccountDatabase,
  userId: string,
  addressId: string,
): Promise<void> {
  try {
    await database.transaction(async (transaction) => {
      await lockAddressOwner(transaction, userId);
      const current = await expectOwnedAddress(transaction, userId, addressId);
      await transaction
        .delete(customerAddresses)
        .where(
          and(
            eq(customerAddresses.id, addressId),
            eq(customerAddresses.userId, userId),
          ),
        );
      if (!current.isDefault) return;

      const replacement = await transaction
        .select({ id: customerAddresses.id })
        .from(customerAddresses)
        .where(eq(customerAddresses.userId, userId))
        .orderBy(asc(customerAddresses.createdAt), asc(customerAddresses.id))
        .limit(1);
      if (replacement[0]) {
        await transaction
          .update(customerAddresses)
          .set({ isDefault: true })
          .where(
            and(
              eq(customerAddresses.id, replacement[0].id),
              eq(customerAddresses.userId, userId),
            ),
          );
      }
    });
  } catch (error) {
    throw toCustomerAccountOperationError(error);
  }
}

export async function listDeliveryAddressOptions(
  database: CustomerAccountDatabase,
  userId: string,
): Promise<DeliveryAddressOption[]> {
  const addresses = await listCustomerAddresses(database, userId);
  return addresses.map((address) => ({
    ...address,
    countryCode: "BR" as const,
    deliveryReady: isDeliveryAddressComplete(address),
  }));
}
