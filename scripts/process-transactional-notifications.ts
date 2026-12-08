import { setTimeout as wait } from "node:timers/promises";
import type { OrderImportAccess } from "@/lib/server/tiktok-shop/order-detail";

async function main() {
  const args = process.argv.slice(2);
  const sendNotifications = args.includes("--send");
  const processTikTokShop = args.includes("--tiktok-shop");
  const watch = args.includes("--watch");
  if (!sendNotifications && !processTikTokShop) {
    console.info("Envio transacional desabilitado para esta execução.");
    return;
  }

  let notificationsConfigured = false;
  if (sendNotifications) {
    const {
      readAdministrativeEmailConfiguration,
      readAdministrativeWhatsAppConfiguration,
    } = await import("@/lib/server/administrative-notification-settings");
    notificationsConfigured = Boolean(
      readAdministrativeEmailConfiguration() ||
        readAdministrativeWhatsAppConfiguration(),
    );
    if (!notificationsConfigured) {
      console.info(
        "Envio administrativo desabilitado ou configuração incompleta.",
      );
    }
  }

  const tikTokSettings = processTikTokShop
    ? await import("@/lib/server/tiktok-shop/authorization-settings")
    : undefined;
  const tikTokEnabled =
    tikTokSettings?.isTikTokShopAuthorizationEnabled() ?? false;
  if (processTikTokShop && !tikTokEnabled) {
    console.info("Processamento de webhooks TikTok Shop desabilitado.");
  }
  if (!notificationsConfigured && !tikTokEnabled) return;

  const { assertConfiguredRailwayDatabase, database } = await import(
    "@/lib/server/database"
  );
  async function tick() {
    await assertConfiguredRailwayDatabase();
    const tasks: Promise<void>[] = [];
    if (notificationsConfigured) {
      tasks.push(
        (async () => {
          const { transactionalNotificationService } = await import(
            "@/lib/server/notifications"
          );
          const result =
            await transactionalNotificationService.processPending();
          if (!result.available) {
            console.info("A fila de notificações ainda não está instalada.");
          } else if (result.configured) {
            console.info(JSON.stringify(result));
          }
        })(),
      );
    }
    if (tikTokSettings && tikTokEnabled) {
      tasks.push(
        (async () => {
          const afterSales = tikTokSettings.isTikTokAfterSalesEnabled();
          const target = tikTokSettings.readTikTokShopTarget();
          const reconcile = tikTokSettings.isTikTokReconciliationEnabled();
          let accessPromise: Promise<OrderImportAccess> | undefined;
          const getAccess = () =>
            (accessPromise ??= import("@/lib/server/tiktok-shop/access").then(
              ({ getTikTokShopAccess }) => getTikTokShopAccess(),
            ));
          const { processTikTokShopWebhooks } = await import(
            "@/lib/server/tiktok-shop/webhook-queue"
          );
          const result = await processTikTokShopWebhooks(database, target, {
            getAfterSalesAccess: afterSales ? getAccess : undefined,
          });
          console.info(JSON.stringify({ tiktokShop: result }));
          const syncStock = tikTokSettings.isTikTokStockSyncEnabled();
          const importOrders = tikTokSettings.isTikTokOrderImportEnabled();
          if (reconcile) {
            const { processTikTokReconciliation } = await import(
              "@/lib/server/tiktok-shop/reconciliation"
            );
            const { configuredTikTokLogisticsConfirmation } = await import(
              "@/lib/server/tiktok-shop/fulfillment"
            );
            const reconciled = await processTikTokReconciliation(
              database,
              target,
              {
                getAccess,
                orders: importOrders,
                finance: tikTokSettings.isTikTokFinanceEnabled(),
                logistics: configuredTikTokLogisticsConfirmation(),
                checkAuthorization: async () => {
                  const { getTikTokShopAuthorization } = await import(
                    "@/lib/server/tiktok-shop/authorization-runtime"
                  );
                  const outcome = await getTikTokShopAuthorization().check();
                  accessPromise = undefined;
                  return outcome;
                },
              },
            );
            console.info(
              JSON.stringify({ tiktokShopReconciliation: reconciled }),
            );
            if (reconciled.available && !reconciled.active) return;
          }
          if (!syncStock && !importOrders) return;
          const access = await getAccess();
          if (importOrders) {
            const { processTikTokShopOrders } = await import(
              "@/lib/server/tiktok-shop/order-import"
            );
            const orders = await processTikTokShopOrders(database, access, {
              deferCancellationStock: afterSales,
            });
            console.info(JSON.stringify({ tiktokShopOrders: orders }));
          }
          if (syncStock) {
            const { processTikTokStock } = await import(
              "@/lib/server/tiktok-shop/stock-sync"
            );
            const stock = await processTikTokStock(database, access, {
              pollEveryMinutes: reconcile ? 15 : undefined,
            });
            console.info(JSON.stringify({ tiktokShopStock: stock }));
          }
        })(),
      );
    }
    const results = await Promise.allSettled(tasks);
    if (results.some(({ status }) => status === "rejected")) {
      throw new Error("Falha no processamento da fila.");
    }
  }
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  if (watch) {
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }
  try {
    do {
      try {
        await tick();
      } catch (error) {
        if (!watch) throw error;
        console.error(
          "Uma fila falhou nesta execução. O worker tentará novamente.",
        );
      }
      if (watch && !stop.signal.aborted) {
        try {
          await wait(60_000, undefined, { signal: stop.signal });
        } catch (error) {
          if (!stop.signal.aborted) throw error;
        }
      }
    } while (watch && !stop.signal.aborted);
  } finally {
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
    await database.$client.end({ timeout: 5 });
  }
}

main().catch(() => {
  console.error("Não foi possível processar uma das filas solicitadas.");
  process.exitCode = 1;
});
