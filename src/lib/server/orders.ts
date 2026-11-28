import "server-only";

import {
  advanceAdminOrderStatus,
  cancelCustomerOrder,
  confirmOrderPayment,
  createOrderReservation,
  expireOrderReservation,
  getAdminOrder,
  getCustomerOrder,
  listAdminOrders,
  listCustomerOrders,
  ordersSchemaAvailable,
} from "@/lib/orders/repository";
import { database } from "@/lib/server/database";

export const orderService = {
  schemaAvailable: () => ordersSchemaAvailable(database),
  async customerOrders(customerUserId: string) {
    if (!(await ordersSchemaAvailable(database))) {
      return { available: false as const, orders: [] };
    }
    return {
      available: true as const,
      orders: await listCustomerOrders(database, customerUserId),
    };
  },
  async customerOrder(customerUserId: string, orderId: string) {
    if (!(await ordersSchemaAvailable(database))) {
      return { available: false as const, order: null };
    }
    return {
      available: true as const,
      order: await getCustomerOrder(database, customerUserId, orderId),
    };
  },
  async adminOrders() {
    if (!(await ordersSchemaAvailable(database))) {
      return { available: false as const, orders: [] };
    }
    return {
      available: true as const,
      orders: await listAdminOrders(database),
    };
  },
  async adminOrder(orderId: string) {
    if (!(await ordersSchemaAvailable(database))) {
      return { available: false as const, order: null };
    }
    return {
      available: true as const,
      order: await getAdminOrder(database, orderId),
    };
  },
  preparePaymentAttempt: (
    customerUserId: string,
    input: Parameters<typeof createOrderReservation>[2],
    options?: Parameters<typeof createOrderReservation>[3],
  ) => createOrderReservation(database, customerUserId, input, options),
  cancel: (customerUserId: string, orderId: string) =>
    cancelCustomerOrder(database, customerUserId, orderId),
  expire: (orderId: string) => expireOrderReservation(database, orderId),
  confirmPayment: (
    orderId: string,
    confirmation: Parameters<typeof confirmOrderPayment>[2],
    options?: Parameters<typeof confirmOrderPayment>[3],
  ) => confirmOrderPayment(database, orderId, confirmation, options),
  advanceFulfillment: (
    orderId: string,
    nextStatus: Parameters<typeof advanceAdminOrderStatus>[2],
  ) => advanceAdminOrderStatus(database, orderId, nextStatus),
};
