import "server-only";

import {
  getOperationalFinancialDashboard,
  reconcileFinancialSnapshot,
  recordFinancialPayout,
} from "@/lib/financial/operations";
import {
  createFinancialChargeRule,
  createFinancialPolicy,
  getFinancialDashboard,
  getProductFinancialPricing,
  listFinancialChargeRules,
  listFinancialPolicies,
  listPricingScenariosForProduct,
  saveProductFinancialPricing,
  validateProductPricingScenario,
} from "@/lib/financial/repository";
import { database } from "@/lib/server/database";
import { getTikTokShopAccess } from "@/lib/server/tiktok-shop/access";
import {
  isTikTokFinanceEnabled,
  readTikTokShopTarget,
} from "@/lib/server/tiktok-shop/authorization-settings";
import { TikTokFinanceError } from "@/lib/server/tiktok-shop/finance-api";
import {
  readTikTokOrderReconciliation,
  reconcileTikTokFinancialOrder,
} from "@/lib/server/tiktok-shop/finance-reconciliation";
import {
  financeSchemaReady,
  getTikTokFinanceConnection,
  readTikTokFinancialEntries,
  readTikTokFinancialStatements,
  synchronizeTikTokFinance,
} from "@/lib/server/tiktok-shop/finance-store";

async function configuredFinanceConnection() {
  let target: ReturnType<typeof readTikTokShopTarget>;
  try {
    target = readTikTokShopTarget();
  } catch {
    return null;
  }
  return getTikTokFinanceConnection(database, target);
}

export const financialService = {
  dashboard: () => getFinancialDashboard(database),
  policies: () => listFinancialPolicies(database),
  rules: () => listFinancialChargeRules(database),
  createPolicy: (
    input: Parameters<typeof createFinancialPolicy>[1],
    actor: string,
  ) => createFinancialPolicy(database, input, actor),
  createRule: (
    input: Parameters<typeof createFinancialChargeRule>[1],
    actor: string,
  ) => createFinancialChargeRule(database, input, actor),
  productPricing: (productId: string) =>
    getProductFinancialPricing(database, productId),
  productScenarios: (productId: string) =>
    listPricingScenariosForProduct(database, productId),
  savePricing: (
    input: Parameters<typeof saveProductFinancialPricing>[1],
    actor: string,
  ) => saveProductFinancialPricing(database, input, actor),
  validateScenario: (id: string, actor: string) =>
    validateProductPricingScenario(database, id, actor),
  operationalDashboard: (
    filters: Parameters<typeof getOperationalFinancialDashboard>[1],
  ) => getOperationalFinancialDashboard(database, filters),
  tiktokDashboard: async (filters: {
    statementId?: string;
    cursor?: string;
    orderId?: string;
    from: Date | null;
    to: Date | null;
  }) => {
    const enabled = isTikTokFinanceEnabled();
    if (!(await financeSchemaReady(database)))
      return { status: "migration_pending", enabled } as const;
    const connection = await configuredFinanceConnection();
    if (!connection) return { status: "shop_unavailable", enabled } as const;
    const [statements, entries, order] = await Promise.all([
      readTikTokFinancialStatements(database, connection, filters),
      filters.statementId
        ? readTikTokFinancialEntries(
            database,
            connection,
            filters.statementId,
            filters.cursor,
          )
        : [],
      filters.orderId
        ? readTikTokOrderReconciliation(database, connection, filters.orderId)
        : null,
    ]);
    return { status: "ready", enabled, statements, entries, order } as const;
  },
  syncTikTokStatements: (
    input: Parameters<typeof synchronizeTikTokFinance>[2],
  ) => synchronizeTikTokFinance(database, getTikTokShopAccess, input),
  reconcileTikTokOrder: async (
    input: Omit<
      Parameters<typeof reconcileTikTokFinancialOrder>[1],
      "connectionId"
    >,
  ) => {
    if (!isTikTokFinanceEnabled())
      throw new TikTokFinanceError("TIKTOK_FINANCE_DISABLED");
    if (!(await financeSchemaReady(database)))
      throw new TikTokFinanceError("TIKTOK_FINANCE_SCHEMA_MISSING");
    const connectionId = await configuredFinanceConnection();
    if (!connectionId)
      throw new TikTokFinanceError("TIKTOK_CONNECTION_INACTIVE");
    return reconcileTikTokFinancialOrder(database, { ...input, connectionId });
  },
  reconcileSnapshot: (
    input: Parameters<typeof reconcileFinancialSnapshot>[1],
    actor: string,
  ) => reconcileFinancialSnapshot(database, input, actor),
  recordPayout: (
    input: Parameters<typeof recordFinancialPayout>[1],
    actor: string,
  ) => recordFinancialPayout(database, input, actor),
};
