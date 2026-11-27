import "server-only";

import {
  createCustomerAddress,
  deleteCustomerAddress,
  getCustomerProfile,
  listCustomerAddresses,
  listDeliveryAddressOptions,
  setDefaultCustomerAddress,
  updateCustomerAddress,
  updateCustomerProfile,
} from "@/lib/customer-account/repository";
import { database } from "@/lib/server/database";

export const customerAccount = {
  profile: (userId: string) => getCustomerProfile(database, userId),
  updateProfile: (
    userId: string,
    input: Parameters<typeof updateCustomerProfile>[2],
  ) => updateCustomerProfile(database, userId, input),
  addresses: (userId: string) => listCustomerAddresses(database, userId),
  deliveryAddresses: (userId: string) =>
    listDeliveryAddressOptions(database, userId),
  createAddress: (
    userId: string,
    input: Parameters<typeof createCustomerAddress>[2],
  ) => createCustomerAddress(database, userId, input),
  updateAddress: (
    userId: string,
    addressId: string,
    input: Parameters<typeof updateCustomerAddress>[3],
  ) => updateCustomerAddress(database, userId, addressId, input),
  setDefaultAddress: (userId: string, addressId: string) =>
    setDefaultCustomerAddress(database, userId, addressId),
  deleteAddress: (userId: string, addressId: string) =>
    deleteCustomerAddress(database, userId, addressId),
};
