import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type Sql, type TransactionSql } from "postgres";

import * as schema from "@/db/schema";
import { WHATSAPP_PAYMENT_NOTIFICATION_KINDS } from "@/db/schema/enums";
import {
  addProductImageMetadata,
  createArtist,
  createCategory,
  createProduct,
  createVariation,
  deleteCategory,
  getProductDetail,
  setArtistActive,
  setProductPublicationStatus,
  updateCategory,
  updateVariation,
  updateVariationStock,
  upsertShippingProfile,
} from "@/lib/admin/catalog-repository";
import { AdminOperationError } from "@/lib/admin/types";
import { MemoryAuthEmailTransport } from "@/lib/auth/email";
import { createCollabAuth } from "@/lib/auth/server-factory";
import {
  getPersistedActiveArtistBySegment,
  getPersistedProductListingBySlug,
  getPersistedProductPreviewById,
  getPersistedPublishedProductBySlug,
  listPersistedProductListings,
  listPersistedPublishedProducts,
  listPersistedVisibleCategories,
  searchPersistedProductListings,
  searchPersistedPublishedProducts,
} from "@/lib/catalog/public-catalog-repository";
import {
  createCustomerAddress,
  deleteCustomerAddress,
  listCustomerAddresses,
  listDeliveryAddressOptions,
  setDefaultCustomerAddress,
  updateCustomerAddress,
  updateCustomerProfile,
} from "@/lib/customer-account/repository";
import { CustomerAccountOperationError } from "@/lib/customer-account/types";
import { calculateGrossedUpPrice } from "@/lib/financial/calculation";
import {
  createFinancialChargeRule,
  createFinancialPolicy,
  saveProductFinancialPricing,
  validateProductPricingScenario,
} from "@/lib/financial/repository";
import { ADMINISTRATIVE_NOTIFICATION_KINDS } from "@/lib/notifications/administrative-email";
import { processTransactionalEmailQueue } from "@/lib/notifications/processor";
import {
  createTransactionalEmailQueue,
  listOrderNotificationStates,
  reconcileMissingTransactionalEmails,
  reconcileMissingWhatsAppNotifications,
  whatsAppNotificationsSchemaAvailable,
} from "@/lib/notifications/repository";
import { TransactionalEmailTransportError } from "@/lib/notifications/transport";
import {
  createWhatsAppPaymentSender,
  resolveAdministrativeWhatsAppConfiguration,
} from "@/lib/notifications/whatsapp";
import {
  cancelCustomerOrder,
  confirmOrderPayment,
  createOrderReservation,
  expireOrderReservation,
  getCustomerOrder,
} from "@/lib/orders/repository";
import { OrderOperationError } from "@/lib/orders/types";
import { beginWebhookEvent } from "@/lib/payments/repository";
import {
  applyStockChannelCommand,
  StockChannelError,
} from "@/lib/server/multichannel-stock";
import {
  assertIsolatedTestTarget,
  MigrationRunnerError,
  runMigrations,
} from "../../scripts/lib/migration-runner";
import { checkChannelRouting } from "./channel-routing";
import { checkMultichannelStock, mapStockFixture } from "./multichannel-stock";
import { checkSalesChannelMigration } from "./sales-channel-migration";
import { checkTikTokAfterSalesWithMock } from "./tiktok-shop-after-sales";
import { checkTikTokShopAuthorizationWithMock } from "./tiktok-shop-authorization";
import { checkTikTokShopCatalogWithMock } from "./tiktok-shop-catalog";
import { checkTikTokFinance } from "./tiktok-shop-finance";
import { checkTikTokShopOrdersWithMock } from "./tiktok-shop-orders";
import { checkTikTokReconciliation } from "./tiktok-shop-reconciliation";
import { checkTikTokShopWebhooksWithMock } from "./tiktok-shop-webhooks";

const databaseUrl = process.env.COLLAB_TEST_DATABASE_URL;
const journeyOnly = process.env.COLLAB_E2E_JOURNEY_ONLY === "true";
const salesChannelsOnly = process.env.COLLAB_SALES_CHANNELS_ONLY === "true";
const financeOnly = process.env.COLLAB_SITE_FINANCE_ONLY === "true";
const catalogOnly = process.env.COLLAB_CATALOG_ONLY === "true";
const integrationEnabled =
  process.env.DATABASE_ENVIRONMENT === "test" &&
  process.env.MIGRATION_TARGET === "isolated-postgres" &&
  Boolean(databaseUrl);

function readErrorCode(error: unknown): string | undefined {
  let current = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (!current || typeof current !== "object") {
      return undefined;
    }

    if ("code" in current && typeof current.code === "string") {
      return current.code;
    }

    current = "cause" in current ? current.cause : undefined;
  }

  return undefined;
}

async function expectPostgresCode(
  operation: Promise<unknown>,
  expectedCode: string,
) {
  await assert.rejects(
    operation,
    (error) => readErrorCode(error) === expectedCode,
  );
}

async function expectRunnerCode(
  operation: Promise<unknown>,
  expectedCode: string,
) {
  await assert.rejects(
    operation,
    (error) =>
      error instanceof MigrationRunnerError && error.code === expectedCode,
  );
}

async function assertIsolationMarker(sql: Sql) {
  const rows = await sql<{ marker: string | null }[]>`
    SELECT shobj_description(oid, 'pg_database') AS marker
    FROM pg_database
    WHERE datname = current_database()
  `;

  assert.equal(rows[0]?.marker, "COLLAB_ISOLATED_TEST_DATABASE");
}

async function attachReadyProductMedia(
  sql: Sql | TransactionSql,
  input: {
    productId: string;
    productImageId: string;
    actorUserId: string;
    largeHeight?: number;
  },
) {
  const assetId = randomUUID();
  const checksum = createHash("sha256").update(assetId).digest("hex");
  await sql`
    INSERT INTO media_assets (
      id, product_id, status, original_object_key, original_content_type,
      original_size_bytes, original_width, original_height, original_sha256,
      idempotency_key, created_by_user_id
    ) VALUES (
      ${assetId}, ${input.productId}, 'ready',
      ${`private/product/${input.productId}/${assetId}/original`},
      'image/png', 128, 640, 480, ${checksum}, ${randomUUID()},
      ${input.actorUserId}
    )
  `;
  for (const kind of ["admin_thumbnail", "card", "gallery", "large"]) {
    await sql`
      INSERT INTO media_variants (
        media_asset_id, kind, object_key, content_type,
        size_bytes, width, height, sha256
      ) VALUES (
        ${assetId}, ${kind},
        ${`private/product/${input.productId}/${assetId}/${kind}.webp`},
        'image/webp', 96, 320, ${kind === "large" ? (input.largeHeight ?? 240) : 240}, ${checksum}
      )
    `;
  }
  await sql`
    INSERT INTO product_media_links (product_image_id, media_asset_id)
    VALUES (${input.productImageId}, ${assetId})
  `;
  return assetId;
}

async function resetIsolatedDatabase(sql: Sql) {
  await assertIsolationMarker(sql);
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
}

async function createMigrationFixture(id: string, migrationSql: string) {
  const directory = await mkdtemp(path.join(tmpdir(), "collab-migrations-"));

  await writeMigrationFixture(directory, id, migrationSql);
  return directory;
}

async function writeMigrationFixture(
  directory: string,
  id: string,
  migrationSql: string,
) {
  const file = `${id}.sql`;
  const sha256 = createHash("sha256").update(migrationSql).digest("hex");

  await Promise.all([
    writeFile(path.join(directory, file), migrationSql, "utf8"),
    writeFile(
      path.join(directory, "manifest.json"),
      `${JSON.stringify(
        {
          formatVersion: 1,
          migrations: [{ id, file, sha256 }],
        },
        null,
        2,
      )}\n`,
      "utf8",
    ),
  ]);

  return sha256;
}

function runnerOptions(migrationsDirectory?: string) {
  return {
    databaseUrl,
    environment: process.env.DATABASE_ENVIRONMENT,
    target: process.env.MIGRATION_TARGET,
    migrationsDirectory,
  };
}

const authBaseURL = "http://127.0.0.1:3000";
const authTestHeaders = {
  origin: authBaseURL,
  "x-forwarded-for": "192.0.2.1",
} as const;

async function authRequest(
  auth: ReturnType<typeof createCollabAuth>,
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: Record<string, unknown>;
    cookie?: string;
    ipAddress?: string;
  } = {},
) {
  const headers = new Headers({
    origin: authBaseURL,
    "x-forwarded-for": options.ipAddress ?? "192.0.2.1",
  });

  if (options.body) {
    headers.set("content-type", "application/json");
  }
  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }

  return auth.handler(
    new Request(`${authBaseURL}/api/auth${path}`, {
      method: options.method ?? "POST",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    }),
  );
}

function readSessionCookie(response: Response): string {
  const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
  const values = getSetCookie
    ? getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  const match = values
    .join(";")
    .match(/(?:^|[;,]\s*)((?:__Secure-)?collab\.session_token=[^;,\s]+)/u);

  assert.ok(match?.[1], "A sessão autenticada deve definir um cookie.");
  return match[1];
}

// biome-ignore format: Manter os cenários PostgreSQL agrupados facilita a auditoria da suíte destrutiva.
test(
  "migration e runner funcionam em PostgreSQL isolado",
  {
    only: journeyOnly || salesChannelsOnly || financeOnly || catalogOnly,
    skip: integrationEnabled
      ? false
      : "PostgreSQL descartável não foi provisionado.",
  },
  async (t) => {
    if (journeyOnly || salesChannelsOnly || financeOnly || catalogOnly) t.runOnly(true);
    assert.ok(databaseUrl);
    assertIsolatedTestTarget(process.env.DATABASE_ENVIRONMENT, process.env.MIGRATION_TARGET, databaseUrl);
    const sql = postgres(databaseUrl, {
      max: 6,
      prepare: false,
      connect_timeout: 10,
      onnotice: () => undefined,
    });
    let artistId = "";
    let categoryId = "";
    let draftProductId = "";
    let publishedProductId = "";
    let defaultVariationId = "";

    try {
      await assertIsolationMarker(sql);

      await t.test(
        "evolui o schema 0010 com vínculos multicanal e preserva dados legados",
        { only: salesChannelsOnly },
        async () => {
          await resetIsolatedDatabase(sql);
          await checkSalesChannelMigration(sql, runnerOptions());
        },
      );

      await t.test("executa a migration uma vez e registra o ledger", { only: salesChannelsOnly }, async () => {
        await resetIsolatedDatabase(sql);

        const firstRun = await runMigrations(runnerOptions());
        const secondRun = await runMigrations(runnerOptions());

        assert.deepEqual(firstRun.applied, [
          "0000_collab_catalog",
          "0001_collab_auth",
          "0002_collab_financial_pricing",
          "0003_collab_media_storage",
          "0004_collab_orders",
          "0005_collab_mercado_pago",
          "0006_collab_financial_operations",
          "0007_collab_fiscal",
          "0008_collab_transactional_notifications",
          "0009_collab_whatsapp_notification_targets",
          "0010_collab_net_margin",
          "0011_collab_sales_channels",
          "0012_collab_tiktok_shop_authorization",
          "0013_collab_tiktok_shop_webhooks",
          "0014_collab_tiktok_shop_catalog",
          "0015_collab_multichannel_stock",
          "0016_collab_tiktok_shop_orders",
          "0017_collab_tiktok_shop_after_sales",
          "0018_collab_tiktok_shop_dispatches",
          "0019_collab_tiktok_shop_finance",
          "0020_collab_tiktok_shop_reconciliation",
          "0021_collab_tiktok_shop_notifications",
          "0022_collab_site_pricing_v3",
          "0023_collab_storefront_publication",
          "0024_collab_artist_logo",
        ]);
        assert.deepEqual(firstRun.skipped, []);
        assert.deepEqual(secondRun.applied, []);
        assert.deepEqual(secondRun.skipped, [
          "0000_collab_catalog",
          "0001_collab_auth",
          "0002_collab_financial_pricing",
          "0003_collab_media_storage",
          "0004_collab_orders",
          "0005_collab_mercado_pago",
          "0006_collab_financial_operations",
          "0007_collab_fiscal",
          "0008_collab_transactional_notifications",
          "0009_collab_whatsapp_notification_targets",
          "0010_collab_net_margin",
          "0011_collab_sales_channels",
          "0012_collab_tiktok_shop_authorization",
          "0013_collab_tiktok_shop_webhooks",
          "0014_collab_tiktok_shop_catalog",
          "0015_collab_multichannel_stock",
          "0016_collab_tiktok_shop_orders",
          "0017_collab_tiktok_shop_after_sales",
          "0018_collab_tiktok_shop_dispatches",
          "0019_collab_tiktok_shop_finance",
          "0020_collab_tiktok_shop_reconciliation",
          "0021_collab_tiktok_shop_notifications",
          "0022_collab_site_pricing_v3",
          "0023_collab_storefront_publication",
          "0024_collab_artist_logo",
        ]);
        assert.equal(firstRun.ledgerTable, "collab_schema_migrations");
        t.diagnostic(`PostgreSQL isolado: ${firstRun.serverVersion}`);

        const tables = await sql<{ tablename: string }[]>`
          SELECT tablename
          FROM pg_tables
          WHERE schemaname = 'public'
          ORDER BY tablename
        `;
        assert.deepEqual(
          tables.map((row) => row.tablename),
          [
            "account",
            "artist_images",
            "artists",
            "categories",
            "collab_schema_migrations",
            "customer_addresses",
            "financial_audit_events",
            "financial_charge_rules",
            "financial_operational_events",
            "financial_order_snapshots",
            "financial_payables",
            "financial_payouts",
            "financial_pricing_policies",
            "fiscal_document_events",
            "fiscal_document_items",
            "fiscal_documents",
            "fiscal_settings",
            "media_assets",
            "media_variants",
            "order_idempotency_keys",
            "order_items",
            "order_status_history",
            "orders",
            "payment_attempts",
            "payment_status_events",
            "payment_webhook_events",
            "product_categories",
            "product_financial_costs",
            "product_fiscal_profiles",
            "product_images",
            "product_media_links",
            "product_pricing_scenarios",
            "product_variations",
            "products",
            "sales_channel_connections",
            "sales_channel_orders",
            "sales_channel_products",
            "sales_channel_skus",
            "sales_channel_sync_state",
            "sales_channels",
            "session",
            "shipping_profiles",
            "stock_channel_commands",
            "stock_channel_policies",
            "stock_movements",
            "stock_reservations",
            "tiktok_after_sale_items",
            "tiktok_after_sale_refunds",
            "tiktok_after_sale_stock_decisions",
            "tiktok_after_sales",
            "tiktok_financial_entries",
            "tiktok_financial_reviews",
            "tiktok_financial_statements",
            "tiktok_package_dispatches",
            "tiktok_shop_authorization_states",
            "tiktok_shop_authorizations",
            "tiktok_shop_listing_drafts",
            "tiktok_shop_webhook_events",
            "tiktok_stock_allocations",
            "transactional_email_attempts",
            "transactional_email_outbox",
            "user",
            "verification",
          ],
        );

        const functions = await sql<{ proname: string }[]>`
          SELECT proname
          FROM pg_proc
          INNER JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
          WHERE pg_namespace.nspname = 'public'
          ORDER BY proname
        `;
        assert.deepEqual(
          functions.map((row) => row.proname),
          [
            "collab_assert_product_financially_publishable",
            "collab_assert_product_media_publishable",
            "collab_assert_product_publishable",
            "collab_assert_stock_exclusivity",
            "collab_enqueue_tiktok_notification",
            "collab_enqueue_transactional_email_event",
            "collab_log_site_available",
            "collab_log_site_reservation",
            "collab_log_tiktok_allocation",
            "collab_prevent_category_cycle",
            "collab_prevent_financial_event_mutation",
            "collab_prevent_fiscal_audit_mutation",
            "collab_prevent_order_append_only_mutation",
            "collab_prevent_payment_event_mutation",
            "collab_prevent_transactional_email_attempt_mutation",
            "collab_protect_approved_financial_configuration",
            "collab_protect_financial_history",
            "collab_protect_order_item_snapshot",
            "collab_protect_validated_cost",
            "collab_queue_tiktok_order_import",
            "collab_record_order_status",
            "collab_require_site_payment_attempt",
            "collab_set_updated_at",
            "collab_tiktok_import_failure_notifications",
            "collab_tiktok_order_notifications",
            "collab_tiktok_stock_notifications",
            "collab_tiktok_suppress_authorization_reminders",
            "collab_tiktok_sync_notifications",
            "collab_tiktok_webhook_failure_notifications",
            "collab_validate_artist_media_ownership",
            "collab_validate_financial_payable_mutation",
            "collab_validate_financial_payout",
            "collab_validate_financial_snapshot_mutation",
            "collab_validate_fiscal_document_mutation",
            "collab_validate_fiscal_settings_mutation",
            "collab_validate_order_item_snapshot",
            "collab_validate_order_transition",
            "collab_validate_payment_attempt_mutation",
            "collab_validate_payment_webhook_mutation",
            "collab_validate_pricing_scenario",
            "collab_validate_product_dependencies",
            "collab_validate_product_financial_dependencies",
            "collab_validate_product_media_dependencies",
            "collab_validate_stock_policy",
            "collab_validate_stock_reservation",
            "collab_validate_stock_reservation_transition",
            "collab_validate_transactional_email_outbox",
          ],
        );

        const triggers = await sql<{ trigger_name: string }[]>`
          SELECT pg_trigger.tgname AS trigger_name
          FROM pg_trigger
          INNER JOIN pg_class ON pg_class.oid = pg_trigger.tgrelid
          INNER JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace
          WHERE pg_namespace.nspname = 'public'
            AND NOT pg_trigger.tgisinternal
          ORDER BY pg_trigger.tgname
        `;
        assert.equal(triggers.length, 89);

        const indexes = await sql<{ indexname: string }[]>`
          SELECT indexname
          FROM pg_indexes
          WHERE schemaname = 'public'
        `;
        const indexNames = new Set(indexes.map((row) => row.indexname));
        assert.ok(indexNames.has("product_variations_default_product_unique"));
        assert.ok(indexNames.has("product_images_primary_product_unique"));
        assert.ok(indexNames.has("customer_addresses_default_user_unique"));
        assert.ok(indexNames.has("order_idempotency_keys_scope_unique"));
        assert.ok(indexNames.has("orders_payment_reference_unique"));
        assert.ok(indexNames.has("payment_attempts_idempotency_unique"));
        assert.ok(indexNames.has("payment_attempts_provider_payment_unique"));
        assert.ok(indexNames.has("financial_payables_artist_unique"));
        assert.ok(indexNames.has("financial_payouts_idempotency_unique"));
        assert.ok(indexNames.has("fiscal_documents_idempotency_unique"));
        assert.ok(indexNames.has("fiscal_documents_active_order_type_unique"));
        assert.ok(indexNames.has("fiscal_document_events_idempotency_unique"));
        assert.ok(
          indexNames.has("transactional_email_outbox_order_kind_unique"),
        );
        assert.ok(
          indexNames.has("transactional_email_attempts_number_unique"),
        );

        const constraints = await sql<{ type: string; total: number }[]>`
          SELECT contype AS type, count(*)::integer AS total
          FROM pg_constraint
          INNER JOIN pg_namespace ON pg_namespace.oid = pg_constraint.connamespace
          WHERE pg_namespace.nspname = 'public'
          GROUP BY contype
        `;
        const constraintTotals = new Map(
          constraints.map((row) => [row.type, row.total]),
        );
        assert.ok((constraintTotals.get("p") ?? 0) >= 26);
        assert.ok((constraintTotals.get("f") ?? 0) >= 39);
        assert.ok((constraintTotals.get("c") ?? 0) >= 64);

        const columnTypes = await sql<
          { table_name: string; column_name: string; data_type: string }[]
        >`
          SELECT table_name, column_name, data_type
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND (
              (table_name = 'customer_addresses' AND column_name = 'user_id')
              OR (table_name = 'shipping_profiles' AND column_name = 'item_height_cm')
              OR (table_name = 'products' AND column_name = 'price_in_cents')
            )
          ORDER BY table_name, column_name
        `;
        assert.deepEqual(Array.from(columnTypes), [
          {
            table_name: "customer_addresses",
            column_name: "user_id",
            data_type: "uuid",
          },
          {
            table_name: "products",
            column_name: "price_in_cents",
            data_type: "integer",
          },
          {
            table_name: "shipping_profiles",
            column_name: "item_height_cm",
            data_type: "numeric",
          },
        ]);
      });

      await t.test(
        "autoriza e renova a loja TikTok Shop com API oficial simulada [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokShopAuthorizationWithMock(sql);
        },
      );

      await t.test(
        "recebe e processa webhooks TikTok Shop com falhas injetadas [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokShopWebhooksWithMock(sql);
        },
      );

      await t.test(
        "configura, vincula e envia o catálogo para aprovação com TikTok Shop simulado [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokShopCatalogWithMock(sql, attachReadyProductMedia);
        },
      );

      await t.test(
        "protege a última unidade e reconcilia estoque TikTok com API simulada",
        { only: salesChannelsOnly },
        async () => {
          await checkMultichannelStock(sql);
        },
      );

      await t.test(
        "importa pedidos TikTok uma vez e concilia reservas por item [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokShopOrdersWithMock(sql);
        },
      );

      await t.test(
        "concilia pós-venda TikTok parcial e protege estoque e reembolsos contra duplicidade [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokAfterSalesWithMock(sql);
        },
      );

      await t.test(
        "isola pagamento, frete e etiquetas entre site e TikTok Shop [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkChannelRouting(sql);
        },
      );

      await t.test(
        "concilia extratos e apura parcelas TikTok com centavos, ajustes e reembolsos [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokFinance(sql);
        },
      );

      await t.test(
        "recupera eventos ausentes e retoma a reconciliação TikTok após falha [MOCK]",
        { only: salesChannelsOnly },
        async () => {
          await checkTikTokReconciliation(sql);
        },
      );

      if (!salesChannelsOnly && !journeyOnly) {
        await t.test("isola as fixtures do marketplace das regressões do site", async () => {
          await resetIsolatedDatabase(sql);
          await runMigrations(runnerOptions());
        });
      }

      await t.test("grava, recupera e processa a outbox de forma atômica e concorrente", async () => {
        const customerId = randomUUID();
        const orderId = randomUUID();
        await sql`
          INSERT INTO "user" (id, name, email, email_verified, role)
          VALUES (
            ${customerId}, 'Cliente Notificação',
            ${`notificacao-${customerId}@example.invalid`}, true, 'CUSTOMER'
          )
        `;
        const createOrder = (writer: Sql | TransactionSql, id: string) =>
          writer`
            INSERT INTO orders (
              id, customer_user_id, status, recipient_name, postal_code,
              street, number, neighborhood, city, state_code,
              merchandise_subtotal_in_cents, shipping_amount_in_cents,
              total_amount_in_cents, reservation_expires_at
            ) VALUES (
              ${id}, ${customerId}, 'awaiting_payment', 'Cliente Notificação',
              '28680000', 'Rua Sintética', '1', 'Centro', 'Lumiar', 'RJ',
              10000, 1000, 11000, now() + interval '15 minutes'
            )
          `;
        const countOutbox = async (writer: Sql | TransactionSql, id: string) =>
          (await writer<{ total: number }[]>`
            SELECT count(*)::integer AS total
            FROM transactional_email_outbox WHERE order_id = ${id}
          `)[0]?.total;

        await sql.begin(async (transaction) => {
          await createOrder(transaction, orderId);
          assert.equal(await countOutbox(transaction, orderId), 1);
          assert.equal(await countOutbox(sql, orderId), 0);
        });
        // A aplicação pode cair após o commit: nenhum callback é necessário.
        assert.equal(await countOutbox(sql, orderId), 1);
        const database = drizzle({ client: sql, schema });
        const queueForPayments = createTransactionalEmailQueue(database, "https://collab.example", ["payment_confirmed"]);
        assert.equal(await queueForPayments.claim(new Date()), null);
        const queue = createTransactionalEmailQueue(database, "https://collab.example", ADMINISTRATIVE_NOTIFICATION_KINDS);
        const processAccepted = () =>
          processTransactionalEmailQueue({
            queue,
            transport: {
              async send() {
                return { providerMessageId: "synthetic-accepted" };
              },
            },
          });
        const reports = await Promise.all([processAccepted(), processAccepted()]);
        assert.equal(reports[0].processed + reports[1].processed, 1);
        assert.equal(reports[0].accepted + reports[1].accepted, 1);
        const outbox = await sql<
          { status: string; attempts_count: number }[]
        >`
          SELECT status, attempts_count
          FROM transactional_email_outbox
          WHERE order_id = ${orderId}
        `;
        assert.deepEqual(outbox[0], {
          status: "accepted",
          attempts_count: 1,
        });
        const attempts = await sql<{ id: string }[]>`
          SELECT id FROM transactional_email_attempts
          WHERE outbox_id = (
            SELECT id FROM transactional_email_outbox WHERE order_id = ${orderId}
          )
        `;
        assert.equal(attempts.length, 1);
        await expectPostgresCode(
          sql`
            UPDATE transactional_email_attempts
            SET result = 'ambiguous'
            WHERE id = ${attempts[0]?.id}
          `,
          "23514",
        );
        const recipientColumns = await sql<{ total: number }[]>`
          SELECT count(*)::integer AS total
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'transactional_email_outbox'
            AND column_name IN ('recipient', 'recipient_email')
        `;
        assert.equal(recipientColumns[0]?.total, 0);

        const rolledBackId = randomUUID();
        await assert.rejects(
          sql.begin(async (transaction) => {
            await createOrder(transaction, rolledBackId);
            assert.equal(await countOutbox(transaction, rolledBackId), 1);
            throw new Error("rollback sintético");
          }),
          /rollback sintético/u,
        );
        const failedId = randomUUID();
        await assert.rejects(
          sql.begin(async (transaction) => {
            await transaction`
              CREATE FUNCTION test_fail_outbox_insert() RETURNS trigger
              LANGUAGE plpgsql AS $$
              BEGIN RAISE EXCEPTION 'falha sintética antes da fila'; END;
              $$
            `;
            await transaction`
              CREATE TRIGGER test_fail_outbox_insert
              BEFORE INSERT ON transactional_email_outbox
              FOR EACH ROW EXECUTE FUNCTION test_fail_outbox_insert()
            `;
            await createOrder(transaction, failedId);
          }),
          /falha sintética antes da fila/u,
        );
        for (const id of [rolledBackId, failedId]) {
          const [persisted] = await sql<{ orders: number; history: number }[]>`
            SELECT
              (SELECT count(*)::integer FROM orders WHERE id = ${id}) AS orders,
              (SELECT count(*)::integer FROM order_status_history WHERE order_id = ${id}) AS history
          `;
          assert.deepEqual(persisted, { orders: 0, history: 0 });
          assert.equal(await countOutbox(sql, id), 0);
        }

        const missedId = randomUUID();
        // Simula histórico persistido durante uma interrupção na captura.
        await sql.begin(async (transaction) => {
          await transaction`
            ALTER TABLE order_status_history DISABLE TRIGGER order_status_history_enqueue_transactional_email
          `;
          await createOrder(transaction, missedId);
          await transaction`
            ALTER TABLE order_status_history ENABLE TRIGGER order_status_history_enqueue_transactional_email
          `;
        });
        assert.equal(await countOutbox(sql, missedId), 0);
        const recoveries = await Promise.all(
          [database, database].map((connection) => reconcileMissingTransactionalEmails(connection, ADMINISTRATIVE_NOTIFICATION_KINDS)),
        );
        assert.deepEqual(recoveries.sort(), [0, 1]);
        assert.equal(await countOutbox(sql, missedId), 1);
        const [identity] = await sql<{ matches: boolean; status: string }[]>`
          SELECT outbox.id = event.id AS matches, orders.status
          FROM transactional_email_outbox outbox
          JOIN collab_transactional_email_events event USING (order_status_history_id)
          JOIN orders ON orders.id = outbox.order_id
          WHERE outbox.order_id = ${missedId}
        `;
        assert.deepEqual(identity, { matches: true, status: "awaiting_payment" });

        const processAmbiguous = () =>
          processTransactionalEmailQueue({
            queue,
            transport: {
              async send() {
                throw new TransactionalEmailTransportError("ambiguous", "PROVIDER_RESPONSE_AMBIGUOUS");
              },
            },
          });
        assert.equal((await processAmbiguous()).failed, 1);
        assert.equal(await reconcileMissingTransactionalEmails(database), 0);
        assert.equal((await processAccepted()).processed, 0);
        const [ambiguous] = await sql<{ status: string; attempts_count: number }[]>`
          SELECT status, attempts_count FROM transactional_email_outbox WHERE order_id = ${missedId}
        `;
        assert.deepEqual(ambiguous, { status: "reconciliation_required", attempts_count: 1 });
      });

      await t.test("protege tentativas, webhooks e histórico de pagamento", async () => {
        const customerId = randomUUID();
        const orderId = randomUUID();
        const attemptId = randomUUID();
        const idempotencyKey = randomUUID();
        const webhookId = randomUUID();
        await sql`
          INSERT INTO "user" (id, name, email, email_verified, role)
          VALUES (
            ${customerId},
            'Cliente Pagamento',
            ${`pagamento-${customerId}@example.invalid`},
            true,
            'CUSTOMER'
          )
        `;
        await sql`
          INSERT INTO orders (
            id, customer_user_id, status, recipient_name, postal_code,
            street, number, neighborhood, city, state_code, country_code,
            merchandise_subtotal_in_cents, shipping_amount_in_cents,
            total_amount_in_cents, reservation_expires_at
          ) VALUES (
            ${orderId}, ${customerId}, 'awaiting_payment', 'Cliente Pagamento',
            '28680000', 'Rua de Teste', '1', 'Centro', 'Nova Friburgo', 'RJ',
            'BR', 14000, 1000, 15000, now() + interval '15 minutes'
          )
        `;
        await sql`
          INSERT INTO payment_attempts (
            id, order_id, idempotency_key, request_sha256, environment,
            amount_in_cents, expires_at
          ) VALUES (
            ${attemptId}, ${orderId}, ${idempotencyKey}, ${"a".repeat(64)},
            'test', 15000, now() + interval '15 minutes'
          )
        `;
        await expectPostgresCode(
          sql`
            INSERT INTO payment_attempts (
              order_id, idempotency_key, request_sha256, environment,
              amount_in_cents, expires_at
            ) VALUES (
              ${orderId}, ${idempotencyKey}, ${"b".repeat(64)}, 'test',
              15000, now() + interval '15 minutes'
            )
          `,
          "23505",
        );
        await expectPostgresCode(
          sql`UPDATE payment_attempts SET amount_in_cents = 1 WHERE id = ${attemptId}`,
          "23514",
        );
        await sql`
          INSERT INTO payment_webhook_events (
            id, provider_event_id, provider_resource_id, request_id,
            event_type, action, live_mode, signature_sha256, payload_sha256
          ) VALUES (
            ${webhookId}, 'event-1', 'payment-1', 'request-1', 'payment',
            'payment.updated', false, ${"c".repeat(64)}, ${"d".repeat(64)}
          )
        `;
        await expectPostgresCode(
          sql`
            UPDATE payment_webhook_events
            SET provider_resource_id = 'payment-2'
            WHERE id = ${webhookId}
          `,
          "23514",
        );
        const statusEvent = await sql<{ id: string }[]>`
          INSERT INTO payment_status_events (
            payment_attempt_id, webhook_event_id, source, provider_status,
            normalized_status, amount_in_cents, currency, payload_sha256,
            observed_at
          ) VALUES (
            ${attemptId}, ${webhookId}, 'webhook', 'pending', 'pending',
            15000, 'BRL', ${"e".repeat(64)}, now()
          )
          RETURNING id
        `;
        await expectPostgresCode(
          sql`
            UPDATE payment_status_events
            SET provider_status = 'approved'
            WHERE id = ${statusEvent[0]?.id ?? randomUUID()}
          `,
          "23514",
        );

        const database = drizzle({ client: sql, schema });
        const observePayment = async (
          status: "rejected" | "refunded",
          confirmed: boolean,
        ) => {
          const input = {
            notification: {
              providerEventId: randomUUID(),
              resourceId: "payment-1",
              type: "payment" as const,
              action: "payment.updated",
              liveMode: false,
            },
            requestId: randomUUID(),
            signatureSha256: "c".repeat(64),
            payloadSha256: "d".repeat(64),
          };
          const event = await beginWebhookEvent(database, input);
          assert.equal(event.duplicate, false);
          await sql.begin(async (transaction) => {
            await transaction`
              INSERT INTO payment_status_events (
                payment_attempt_id, webhook_event_id, source, provider_status,
                normalized_status, amount_in_cents, currency, payload_sha256,
                observed_at
              ) VALUES (
                ${attemptId}, ${event.id}, 'webhook', ${status},
                ${status}::payment_attempt_status, 15000, 'BRL',
                ${"e".repeat(64)}, now()
              )
            `;
            if (confirmed) {
              await transaction`
                UPDATE payment_webhook_events
                SET processing_status = 'processed', payment_attempt_id = ${attemptId},
                  processed_at = now()
                WHERE id = ${event.id}
              `;
            }
          });
          if (confirmed) {
            const duplicate = await beginWebhookEvent(database, input);
            assert.equal(duplicate.id, event.id);
            assert.equal(duplicate.duplicate, true);
            assert.equal(duplicate.processingStatus, "processed");
          }
        };
        await observePayment("refunded", false);
        assert.equal(await reconcileMissingTransactionalEmails(database), 0);
        const [unconfirmed] = await sql<{ total: number }[]>`
          SELECT count(*)::integer AS total FROM transactional_email_outbox
          WHERE order_id = ${orderId} AND payment_status_event_id IS NOT NULL
        `;
        assert.equal(unconfirmed?.total, 0);
        await observePayment("rejected", true);
        await observePayment("rejected", true);
        await observePayment("refunded", true);
        const paymentNotifications = await sql<{ kind: string }[]>`
          SELECT kind FROM transactional_email_outbox
          WHERE order_id = ${orderId} AND payment_status_event_id IS NOT NULL
          ORDER BY kind
        `;
        assert.deepEqual(paymentNotifications.map(({ kind }) => kind), [
          "payment_not_completed",
          "refund_confirmed",
        ]);

        const concurrentOrderId = randomUUID();
        await sql`
          INSERT INTO orders (
            id, customer_user_id, status, recipient_name, postal_code,
            street, number, neighborhood, city, state_code, country_code,
            merchandise_subtotal_in_cents, shipping_amount_in_cents,
            total_amount_in_cents, reservation_expires_at
          ) VALUES (
            ${concurrentOrderId}, ${customerId}, 'awaiting_payment',
            'Cliente Pagamento', '28680000', 'Rua de Teste', '2', 'Centro',
            'Nova Friburgo', 'RJ', 'BR', 14000, 1000, 15000,
            now() + interval '15 minutes'
          )
        `;
        const concurrent = await Promise.allSettled([
          sql`
            INSERT INTO payment_attempts (
              order_id, idempotency_key, request_sha256, environment,
              amount_in_cents, expires_at
            ) VALUES (
              ${concurrentOrderId}, ${randomUUID()}, ${"f".repeat(64)},
              'test', 15000, now() + interval '15 minutes'
            )
          `,
          sql`
            INSERT INTO payment_attempts (
              order_id, idempotency_key, request_sha256, environment,
              amount_in_cents, expires_at
            ) VALUES (
              ${concurrentOrderId}, ${randomUUID()}, ${"1".repeat(64)},
              'test', 15000, now() + interval '15 minutes'
            )
          `,
        ]);
        assert.equal(
          concurrent.filter(({ status }) => status === "fulfilled").length,
          1,
        );
        assert.equal(
          concurrent.filter(
            (result) =>
              result.status === "rejected" &&
              readErrorCode(result.reason) === "23505",
          ).length,
          1,
        );
      });

      await t.test("protege snapshots, eventos e repasses financeiros", async () => {
        const actorId = randomUUID();
        const customerId = randomUUID();
        const orderId = randomUUID();
        const attemptId = randomUUID();
        const snapshotId = randomUUID();
        const payableId = randomUUID();
        await sql`
          INSERT INTO "user" (id, name, email, email_verified, role)
          VALUES
            (${actorId}, 'Admin Financeiro', ${`finance-admin-${actorId}@example.invalid`}, true, 'ADMIN'),
            (${customerId}, 'Cliente Financeiro', ${`finance-customer-${customerId}@example.invalid`}, true, 'CUSTOMER')
        `;
        await sql`
          INSERT INTO orders (
            id, customer_user_id, status, recipient_name, postal_code,
            street, number, neighborhood, city, state_code, country_code,
            merchandise_subtotal_in_cents, shipping_amount_in_cents,
            total_amount_in_cents, reservation_expires_at
          ) VALUES (
            ${orderId}, ${customerId}, 'awaiting_payment', 'Cliente Financeiro',
            '28680000', 'Rua Financeira', '1', 'Centro', 'Nova Friburgo',
            'RJ', 'BR', 14000, 1000, 15000, now() + interval '15 minutes'
          )
        `;
        await sql`
          INSERT INTO payment_attempts (
            id, order_id, idempotency_key, request_sha256, environment,
            amount_in_cents, expires_at
          ) VALUES (
            ${attemptId}, ${orderId}, ${randomUUID()}, ${"8".repeat(64)},
            'test', 15000, now() + interval '15 minutes'
          )
        `;
        await sql`
          INSERT INTO financial_order_snapshots (
            id, order_id, payment_attempt_id, provider_payment_id,
            provider_status, merchandise_amount_in_cents,
            shipping_amount_in_cents, transaction_amount_in_cents,
            artist_cost_in_cents, commercial_addition_in_cents,
            owner_share_in_cents, organizer_share_in_cents,
            rounding_residual_in_cents, expected_payment_fee_in_cents,
            expected_tax_in_cents, calculation_version, payment_payload_sha256
          ) VALUES (
            ${snapshotId}, ${orderId}, ${attemptId}, ${`provider-${snapshotId}`},
            'approved', 14000, 1000, 15000, 10000, 4000, 2000, 2000, 0,
            300, 0, 'collab-pricing-v1', ${"9".repeat(64)}
          )
        `;
        await expectPostgresCode(
          sql`UPDATE financial_order_snapshots SET artist_cost_in_cents = 1 WHERE id = ${snapshotId}`,
          "23514",
        );
        const event = await sql<{ id: string }[]>`
          INSERT INTO financial_operational_events (
            snapshot_id, actor_user_id, kind, source, amount_in_cents,
            idempotency_key, reference, payload_sha256, effective_at
          ) VALUES (
            ${snapshotId}, ${actorId}, 'reconciliation', 'admin', 14700,
            ${`event-${snapshotId}`}, 'extrato-isolado', ${"a".repeat(64)}, now()
          ) RETURNING id
        `;
        await expectPostgresCode(
          sql`UPDATE financial_operational_events SET amount_in_cents = 1 WHERE id = ${event[0]?.id ?? randomUUID()}`,
          "23514",
        );
        await sql`
          INSERT INTO financial_payables (
            id, snapshot_id, beneficiary_kind, amount_in_cents
          ) VALUES (${payableId}, ${snapshotId}, 'owner', 2000)
        `;
        await expectPostgresCode(
          sql`
            INSERT INTO financial_payouts (
              payable_id, actor_user_id, idempotency_key,
              amount_in_cents, paid_at, reference
            ) VALUES (${payableId}, ${actorId}, ${randomUUID()}, 1000, now(), 'bloqueado')
          `,
          "23514",
        );
        await sql`
          UPDATE financial_payables SET status = 'eligible' WHERE id = ${payableId}
        `;
        await sql`
          INSERT INTO financial_payouts (
            payable_id, actor_user_id, idempotency_key,
            amount_in_cents, paid_at, reference
          ) VALUES (${payableId}, ${actorId}, ${randomUUID()}, 1500, now(), 'repasse-isolado')
        `;
        await expectPostgresCode(
          sql`
            INSERT INTO financial_payouts (
              payable_id, actor_user_id, idempotency_key,
              amount_in_cents, paid_at, reference
            ) VALUES (${payableId}, ${actorId}, ${randomUUID()}, 501, now(), 'excesso')
          `,
          "23514",
        );
      });

      await t.test("protege hierarquias de categorias, inclusive concorrentes", async () => {
        const rootId = randomUUID();
        const childId = randomUUID();
        await sql`
          INSERT INTO categories (id, name, slug)
          VALUES
            (${rootId}, 'Raiz', ${`raiz-${rootId}`}),
            (${childId}, 'Filha', ${`filha-${childId}`})
        `;
        await sql`
          UPDATE categories
          SET parent_id = ${rootId}
          WHERE id = ${childId}
        `;

        const selfId = randomUUID();
        await expectPostgresCode(
          sql`
            INSERT INTO categories (id, name, slug, parent_id)
            VALUES (${selfId}, 'Inválida', ${`invalida-${selfId}`}, ${selfId})
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            UPDATE categories
            SET parent_id = ${childId}
            WHERE id = ${rootId}
          `,
          "23514",
        );

        const categoryA = randomUUID();
        const categoryB = randomUUID();
        await sql`
          INSERT INTO categories (id, name, slug)
          VALUES
            (${categoryA}, 'Concorrente A', ${`concorrente-a-${categoryA}`}),
            (${categoryB}, 'Concorrente B', ${`concorrente-b-${categoryB}`})
        `;

        const firstClient = postgres(databaseUrl, { max: 1, prepare: false });
        const secondClient = postgres(databaseUrl, { max: 1, prepare: false });
        let releaseFirst: () => void = () => {};
        let markFirstReady: () => void = () => {};
        const firstGate = new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        const firstReady = new Promise<void>((resolve) => {
          markFirstReady = resolve;
        });

        try {
          const firstUpdate = firstClient.begin(async (transaction) => {
            await transaction`
              UPDATE categories SET parent_id = ${categoryB}
              WHERE id = ${categoryA}
            `;
            markFirstReady();
            await firstGate;
          });
          await firstReady;

          const secondUpdate = secondClient.begin(async (transaction) => {
            await transaction`
              UPDATE categories SET parent_id = ${categoryA}
              WHERE id = ${categoryB}
            `;
          });
          const secondAssertion = expectPostgresCode(secondUpdate, "23514");

          await new Promise((resolve) => setTimeout(resolve, 100));
          releaseFirst();
          await firstUpdate;
          await secondAssertion;
        } finally {
          releaseFirst();
          await Promise.all([
            firstClient.end({ timeout: 5 }),
            secondClient.end({ timeout: 5 }),
          ]);
        }
      });

      await t.test("valida estados e dependências de publicação", async () => {
        artistId = randomUUID();
        categoryId = randomUUID();
        draftProductId = randomUUID();
        publishedProductId = randomUUID();
        defaultVariationId = randomUUID();

        await sql`
          INSERT INTO artists (id, artistic_name, biography)
          VALUES (${artistId}, 'Artista Integração', 'Biografia de integração')
        `;
        await sql`
          INSERT INTO categories (id, name, slug)
          VALUES (${categoryId}, 'Integração', ${`integracao-${categoryId}`})
        `;
        await sql`
          INSERT INTO products (
            id, name, slug, artist_id, price_in_cents, publication_status
          )
          VALUES (
            ${draftProductId},
            'Rascunho',
            ${`rascunho-${draftProductId}`},
            ${artistId},
            1000,
            'draft'
          )
        `;
        await sql`
          INSERT INTO products (
            name, slug, artist_id, price_in_cents, publication_status
          )
          VALUES (
            'Arquivado',
            ${`arquivado-${randomUUID()}`},
            ${artistId},
            1000,
            'archived'
          )
        `;

        await expectPostgresCode(
          sql`
            INSERT INTO products (
              name, slug, artist_id, price_in_cents,
              publication_status, published_at
            )
            VALUES (
              'Incompleto',
              ${`incompleto-${randomUUID()}`},
              ${artistId},
              1000,
              'published',
              now()
            )
          `,
          "23514",
        );

        await expectPostgresCode(
          sql.begin(async (transaction) => {
            await transaction`
              INSERT INTO products (
                name, slug, description, artist_id, material,
                production_technique, price_in_cents,
                publication_status, published_at
              )
              VALUES (
                'Sem dependências',
                ${`sem-dependencias-${randomUUID()}`},
                'Descrição',
                ${artistId},
                'Material',
                'Técnica',
                1000,
                'published',
                now()
              )
            `;
          }),
          "23514",
        );

        await sql.begin(async (transaction) => {
          const financialActorId = randomUUID();
          const primaryImageId = randomUUID();
          const policyId = randomUUID();
          const paymentRuleId = randomUUID();
          const taxRuleId = randomUUID();
          const costId = randomUUID();
          await transaction`
            INSERT INTO products (
              id, name, slug, description, artist_id, material,
              production_technique, price_in_cents,
              publication_status, published_at
            )
            VALUES (
              ${publishedProductId},
              'Publicado',
              ${`publicado-${publishedProductId}`},
              'Descrição completa',
              ${artistId},
              'Cerâmica',
              'Modelagem manual',
              14001,
              'draft',
              NULL
            )
          `;
          await transaction`
            INSERT INTO product_categories (product_id, category_id)
            VALUES (${publishedProductId}, ${categoryId})
          `;
          await transaction`
            INSERT INTO product_variations (
              id, product_id, sku, available_quantity, is_default
            )
            VALUES (
              ${defaultVariationId},
              ${publishedProductId},
              'COLLAB-INTEGRATION-001',
              5,
              true
            )
          `;
          await transaction`
            INSERT INTO product_images (
              id, product_id, file_path, alt_text, display_order, is_primary
            )
            VALUES (
              ${primaryImageId},
              ${publishedProductId},
              '/integration/primary.webp',
              'Imagem principal de integração',
              0,
              true
            )
          `;
          await transaction`
            INSERT INTO "user" (id, name, email, email_verified, role)
            VALUES (${financialActorId}, 'Admin Financeiro Isolado', ${`finance-${financialActorId}@example.com`}, true, 'ADMIN')
          `;
          await attachReadyProductMedia(transaction, {
            productId: publishedProductId,
            productImageId: primaryImageId,
            actorUserId: financialActorId,
          });
          await transaction`
            INSERT INTO financial_pricing_policies (
              id, code, version, status, effective_from, source,
              approved_by_user_id, approved_at
            ) VALUES (
              ${policyId}, ${`POLICY_${financialActorId.replaceAll("-", "")}`}, 1,
              'approved', now() - interval '1 day', 'Teste isolado',
              ${financialActorId}, now()
            )
          `;
          await transaction`
            INSERT INTO financial_charge_rules (
              id, kind, name, payment_method, percentage_basis_points,
              fixed_amount_in_cents, incidence_base, application_scope,
              status, effective_from, source, approved_by_user_id, approved_at
            ) VALUES
              (${paymentRuleId}, 'payment_fee', 'Taxa isolada', 'pix', 0, 1,
               'final_merchandise', 'per_item', 'approved', now() - interval '1 day',
               'Teste isolado', ${financialActorId}, now()),
              (${taxRuleId}, 'tax', 'Tributo zero validado', NULL, 0, 0,
               'commercial_base', 'per_item', 'approved', now() - interval '1 day',
               'Teste isolado', ${financialActorId}, now())
          `;
          await transaction`
            INSERT INTO product_financial_costs (
              id, product_id, policy_id, artist_cost_in_cents,
              commercial_addition_in_cents, owner_share_in_cents,
              organizer_share_in_cents, rounding_residual_in_cents,
              commercial_base_in_cents, calculation_version
            ) VALUES (
              ${costId}, ${publishedProductId}, ${policyId}, 10000,
              4000, 2000, 2000, 0, 14000, 'collab-pricing-v1'
            )
          `;
          await transaction`
            INSERT INTO product_pricing_scenarios (
              cost_id, payment_method, payment_fee_rule_id, tax_rule_id,
              expected_payment_fee_in_cents, expected_tax_in_cents,
              calculation_residual_in_cents, final_merchandise_price_in_cents,
              status, is_default, calculation_version,
              validated_by_user_id, validated_at
            ) VALUES (
              ${costId}, 'pix', ${paymentRuleId}, ${taxRuleId}, 1, 0, 0, 14001,
              'validated', true, 'collab-pricing-v1', ${financialActorId}, now()
            )
          `;
          await transaction`
            UPDATE products
            SET publication_status = 'published', published_at = now()
            WHERE id = ${publishedProductId}
          `;
        });

        const simpleVariation = await sql<
          { color: string | null; size: string | null }[]
        >`
          SELECT color, size
          FROM product_variations
          WHERE id = ${defaultVariationId}
        `;
        assert.deepEqual(simpleVariation[0], { color: null, size: null });

        await expectPostgresCode(
          sql`DELETE FROM products WHERE id = ${publishedProductId}`,
          "23001",
        );
        await expectPostgresCode(
          sql.begin(async (transaction) => {
            await transaction`
              DELETE FROM product_categories
              WHERE product_id = ${publishedProductId}
                AND category_id = ${categoryId}
            `;
          }),
          "23514",
        );
      });

      await t.test("protege preparação e auditoria fiscal sem emitir notas", async () => {
        const actorRows = await sql<{ id: string }[]>`
          SELECT id FROM "user" WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1
        `;
        const actorId = actorRows[0]?.id;
        assert.ok(actorId);
        await expectPostgresCode(
          sql`
            INSERT INTO fiscal_settings (
              legal_name, status, issuer_environment, updated_by_user_id
            ) VALUES ('Incompleta', 'validated', 'disabled', ${actorId})
          `,
          "23514",
        );
        const setting = await sql<{ id: string }[]>`
          INSERT INTO fiscal_settings (
            status, issuer_environment, updated_by_user_id
          ) VALUES ('incomplete', 'disabled', ${actorId})
          RETURNING id
        `;
        await sql`
          INSERT INTO product_fiscal_profiles (
            product_id, status, ncm, cest, origin_code, default_cfop,
            commercial_unit, updated_by_user_id
          ) VALUES (
            ${publishedProductId}, 'pending_accounting_validation', '00000000',
            '0000000', '0', '5102', 'UN', ${actorId}
          )
        `;
        const sourceRows = await sql<
          {
            scenario_id: string;
            policy_code: string;
            policy_version: number;
            calculation_version: string;
            product_id: string;
            artist_id: string;
            variation_id: string;
            product_name: string;
            artist_name: string;
            sku: string;
            unit_price_in_cents: number;
          }[]
        >`
          SELECT scenario.id AS scenario_id, policy.code AS policy_code,
            policy.version AS policy_version,
            scenario.calculation_version AS calculation_version,
            product.id AS product_id, artist.id AS artist_id,
            variation.id AS variation_id,
            product.name AS product_name, artist.artistic_name AS artist_name,
            variation.sku AS sku,
            scenario.final_merchandise_price_in_cents AS unit_price_in_cents
          FROM product_pricing_scenarios scenario
          INNER JOIN product_financial_costs cost ON cost.id = scenario.cost_id
          INNER JOIN financial_pricing_policies policy ON policy.id = cost.policy_id
          INNER JOIN products product ON product.id = cost.product_id
          INNER JOIN artists artist ON artist.id = product.artist_id
          INNER JOIN product_variations variation ON variation.product_id = product.id
          WHERE product.id = ${publishedProductId}
            AND variation.id = ${defaultVariationId}
            AND scenario.status = 'validated'
          LIMIT 1
        `;
        const source = sourceRows[0];
        assert.ok(source);
        const eligibilityRows = await sql<
          {
            product_published: boolean;
            artist_active: boolean;
            variation_active: boolean;
            scenario_validated: boolean;
            scenario_default: boolean;
            scenario_price_matches: boolean;
            catalog_price_matches: boolean;
            product_name_matches: boolean;
            artist_name_matches: boolean;
            sku_matches: boolean;
            policy_code_matches: boolean;
            policy_version_matches: boolean;
            calculation_version_matches: boolean;
          }[]
        >`
          SELECT
            product.publication_status = 'published' AS product_published,
            artist.is_active AS artist_active,
            variation.is_active AS variation_active,
            scenario.status = 'validated' AS scenario_validated,
            scenario.is_default AS scenario_default,
            scenario.final_merchandise_price_in_cents = ${source.unit_price_in_cents} AS scenario_price_matches,
            coalesce(variation.specific_price_in_cents, product.price_in_cents) = ${source.unit_price_in_cents} AS catalog_price_matches,
            product.name = ${source.product_name} AS product_name_matches,
            artist.artistic_name = ${source.artist_name} AS artist_name_matches,
            variation.sku = ${source.sku} AS sku_matches,
            policy.code = ${source.policy_code} AS policy_code_matches,
            policy.version = ${source.policy_version} AS policy_version_matches,
            scenario.calculation_version = ${source.calculation_version} AS calculation_version_matches
          FROM product_variations variation
          INNER JOIN products product ON product.id = variation.product_id
          INNER JOIN artists artist ON artist.id = product.artist_id
          INNER JOIN product_financial_costs cost ON cost.product_id = product.id
          INNER JOIN product_pricing_scenarios scenario ON scenario.cost_id = cost.id
          INNER JOIN financial_pricing_policies policy ON policy.id = cost.policy_id
          WHERE product.id = ${source.product_id}
            AND variation.id = ${source.variation_id}
            AND artist.id = ${source.artist_id}
            AND scenario.id = ${source.scenario_id}
        `;
        assert.ok(
          eligibilityRows[0] &&
            Object.values(eligibilityRows[0]).every((value) => value === true),
          JSON.stringify(eligibilityRows[0]),
        );
        const customerId = randomUUID();
        const orderId = randomUUID();
        const orderItemId = randomUUID();
        const paymentAttemptId = randomUUID();
        const documentId = randomUUID();
        const idempotencyKey = randomUUID();
        await sql`
          INSERT INTO "user" (id, name, email, email_verified, role)
          VALUES (
            ${customerId}, 'Cliente Fiscal',
            ${`fiscal-customer-${customerId}@example.invalid`}, true, 'CUSTOMER'
          )
        `;
        await sql`
          INSERT INTO orders (
            id, customer_user_id, status, recipient_name, postal_code,
            street, number, neighborhood, city, state_code, country_code,
            merchandise_subtotal_in_cents, shipping_amount_in_cents,
            total_amount_in_cents, payment_provider, payment_reference, paid_at
          ) VALUES (
            ${orderId}, ${customerId}, 'paid', 'Cliente Fiscal', '28680000',
            'Rua Fiscal', '1', 'Centro', 'Nova Friburgo', 'RJ', 'BR',
            14001, 999, 15000, 'mercado_pago', ${`fiscal-${orderId}`}, now()
          )
        `;
        await sql`
          INSERT INTO order_items (
            id, order_id, product_id, variation_id, artist_id,
            pricing_scenario_id, product_name, artist_name, sku,
            variation_snapshot, financial_policy_code,
            financial_policy_version, financial_calculation_version,
            quantity, unit_price_in_cents, subtotal_in_cents
          ) VALUES (
            ${orderItemId}, ${orderId}, ${source.product_id},
            ${source.variation_id}, ${source.artist_id}, ${source.scenario_id},
            ${source.product_name}, ${source.artist_name}, ${source.sku},
            (SELECT jsonb_build_object(
              'color', color, 'size', size, 'characteristics', characteristics
            ) FROM product_variations WHERE id = ${source.variation_id}),
            ${source.policy_code}, ${source.policy_version},
            ${source.calculation_version}, 1, ${source.unit_price_in_cents},
            ${source.unit_price_in_cents}
          )
        `;
        await sql`
          INSERT INTO payment_attempts (
            id, order_id, idempotency_key, request_sha256, environment,
            status, preference_id, checkout_url, provider_payment_id,
            amount_in_cents, expires_at
          ) VALUES (
            ${paymentAttemptId}, ${orderId}, ${randomUUID()}, ${"b".repeat(64)},
            'test', 'approved', ${`pref-${paymentAttemptId}`},
            'https://example.invalid/checkout', ${`pay-${paymentAttemptId}`},
            15000, now() + interval '15 minutes'
          )
        `;
        await sql`
          INSERT INTO fiscal_documents (
            id, order_id, fiscal_setting_id, payment_attempt_id,
            document_type, idempotency_key, created_by_user_id,
            updated_by_user_id
          ) VALUES (
            ${documentId}, ${orderId}, ${setting[0]?.id}, ${paymentAttemptId},
            'nfe', ${idempotencyKey}, ${actorId}, ${actorId}
          )
        `;
        await sql`
          INSERT INTO fiscal_document_items (
            fiscal_document_id, order_item_id, product_id, artist_id,
            product_name, artist_name, sku, quantity, unit_amount_in_cents,
            total_amount_in_cents, artist_cost_in_cents, ncm, cest,
            origin_code, cfop, commercial_unit
          ) VALUES (
            ${documentId}, ${orderItemId}, ${publishedProductId}, ${artistId},
            ${source.product_name}, ${source.artist_name}, ${source.sku}, 1,
            14001, 14001, 10000, '00000000', '0000000', '0', '5102', 'UN'
          )
        `;
        const eventRows = await sql<{ id: string }[]>`
          INSERT INTO fiscal_document_events (
            fiscal_document_id, kind, source, previous_status, next_status,
            actor_user_id, idempotency_key, payload_sha256, occurred_at
          ) VALUES (
            ${documentId}, 'draft_created', 'admin', NULL, 'draft', ${actorId},
            ${`draft:${idempotencyKey}`}, ${"c".repeat(64)}, now()
          ) RETURNING id
        `;
        await expectPostgresCode(
          sql`
            INSERT INTO fiscal_documents (
              order_id, fiscal_setting_id, payment_attempt_id, document_type,
              idempotency_key, created_by_user_id, updated_by_user_id
            ) VALUES (
              ${orderId}, ${setting[0]?.id}, ${paymentAttemptId}, 'nfe',
              ${idempotencyKey}, ${actorId}, ${actorId}
            )
          `,
          "23505",
        );
        await sql`
          UPDATE fiscal_documents SET status = 'pending_submission'
          WHERE id = ${documentId}
        `;
        await sql`
          UPDATE fiscal_documents SET status = 'submitted'
          WHERE id = ${documentId}
        `;
        await expectPostgresCode(
          sql`
            UPDATE fiscal_documents SET status = 'authorized'
            WHERE id = ${documentId}
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            UPDATE fiscal_document_events SET kind = 'error'
            WHERE id = ${eventRows[0]?.id ?? randomUUID()}
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            UPDATE fiscal_document_items SET artist_cost_in_cents = 1
            WHERE fiscal_document_id = ${documentId}
          `,
          "23514",
        );
      });

      await t.test("protege estoque e imagens em alterações concorrentes", async () => {
        await expectPostgresCode(
          sql`
            INSERT INTO product_variations (
              product_id, sku, available_quantity
            )
            VALUES (${draftProductId}, 'COLLAB-INTEGRATION-001', 1)
          `,
          "23505",
        );

        const actorRows = await sql<{ id: string }[]>`
          SELECT id FROM "user" WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1
        `;
        const actorId = actorRows[0]?.id;
        assert.ok(actorId);
        const crossAssetId = randomUUID();
        const crossImageId = randomUUID();
        const checksum = createHash("sha256")
          .update(crossAssetId)
          .digest("hex");
        await expectPostgresCode(
          sql.begin(async (transaction) => {
            await transaction`
              INSERT INTO media_assets (
                id, product_id, status, original_object_key,
                original_content_type, original_size_bytes, original_width,
                original_height, original_sha256, idempotency_key,
                created_by_user_id
              ) VALUES (
                ${crossAssetId}, ${draftProductId}, 'ready',
                ${`private/product/${draftProductId}/${crossAssetId}/original`},
                'image/png', 128, 640, 480, ${checksum}, ${randomUUID()},
                ${actorId}
              )
            `;
            await transaction`
              INSERT INTO product_images (
                id, product_id, file_path, alt_text, display_order, is_primary
              ) VALUES (
                ${crossImageId}, ${publishedProductId},
                ${`private/product/${draftProductId}/${crossAssetId}/gallery.webp`},
                'Tentativa de vínculo cruzado', 2, false
              )
            `;
            await transaction`
              INSERT INTO product_media_links (product_image_id, media_asset_id)
              VALUES (${crossImageId}, ${crossAssetId})
            `;
          }),
          "23514",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO product_variations (
              product_id, sku, available_quantity
            )
            VALUES (${draftProductId}, 'COLLAB-INTEGRATION-NEGATIVE', -1)
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO product_variations (
              product_id, sku, available_quantity, is_default
            )
            VALUES (${publishedProductId}, 'COLLAB-INTEGRATION-002', 1, true)
          `,
          "23505",
        );

        await expectPostgresCode(
          sql`
            INSERT INTO product_images (
              product_id, file_path, alt_text, display_order, is_primary
            )
            VALUES (
              ${publishedProductId},
              '/integration/second-primary.webp',
              'Segunda principal',
              1,
              true
            )
          `,
          "23505",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO product_images (
              product_id, file_path, alt_text, display_order
            )
            VALUES (
              ${publishedProductId},
              '/integration/repeated-order.webp',
              'Ordem repetida',
              0
            )
          `,
          "23505",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO product_images (
              product_id, file_path, alt_text, display_order
            )
            VALUES (
              ${randomUUID()},
              '/integration/orphan.webp',
              'Imagem órfã',
              0
            )
          `,
          "23503",
        );

        const concurrentProductId = randomUUID();
        const variationA = randomUUID();
        const variationB = randomUUID();
        await sql`
          INSERT INTO products (
            id, name, slug, artist_id, price_in_cents
          )
          VALUES (
            ${concurrentProductId},
            'Estoque concorrente',
            ${`estoque-concorrente-${concurrentProductId}`},
            ${artistId},
            1000
          )
        `;
        await sql`
          INSERT INTO product_variations (
            id, product_id, sku, available_quantity
          )
          VALUES
            (${variationA}, ${concurrentProductId}, ${`CONCURRENT-${variationA.toUpperCase()}`}, 1),
            (${variationB}, ${concurrentProductId}, ${`CONCURRENT-${variationB.toUpperCase()}`}, 1)
        `;

        const firstClient = postgres(databaseUrl, { max: 1, prepare: false });
        const secondClient = postgres(databaseUrl, { max: 1, prepare: false });
        let releaseFirst: () => void = () => {};
        let markFirstReady: () => void = () => {};
        const firstGate = new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        const firstReady = new Promise<void>((resolve) => {
          markFirstReady = resolve;
        });

        try {
          const firstUpdate = firstClient.begin(async (transaction) => {
            await transaction`
              UPDATE product_variations SET is_default = true
              WHERE id = ${variationA}
            `;
            markFirstReady();
            await firstGate;
          });
          await firstReady;

          const secondUpdate = secondClient.begin(async (transaction) => {
            await transaction`
              UPDATE product_variations SET is_default = true
              WHERE id = ${variationB}
            `;
          });
          const secondAssertion = expectPostgresCode(secondUpdate, "23505");

          await new Promise((resolve) => setTimeout(resolve, 100));
          releaseFirst();
          await firstUpdate;
          await secondAssertion;
        } finally {
          releaseFirst();
          await Promise.all([
            firstClient.end({ timeout: 5 }),
            secondClient.end({ timeout: 5 }),
          ]);
        }
      });

      await t.test("valida logística, herança e timestamps", async () => {
        const productProfile = await sql<{ id: string }[]>`
          INSERT INTO shipping_profiles (
            product_id,
            item_weight_grams,
            item_height_cm,
            item_width_cm,
            item_length_cm,
            package_weight_grams,
            package_height_cm,
            package_width_cm,
            package_length_cm,
            is_fragile,
            ships_separately,
            units_per_package
          )
          VALUES (
            ${publishedProductId}, 500, 10, 12, 14, 650, 13, 15, 17,
            true, true, 1
          )
          RETURNING id
        `;
        const inheritedProfile = await sql<{ effective_id: string }[]>`
          SELECT COALESCE(variation_profile.id, product_profile.id) AS effective_id
          FROM product_variations
          LEFT JOIN shipping_profiles AS variation_profile
            ON variation_profile.variation_id = product_variations.id
          LEFT JOIN shipping_profiles AS product_profile
            ON product_profile.product_id = product_variations.product_id
          WHERE product_variations.id = ${defaultVariationId}
        `;
        assert.equal(inheritedProfile[0]?.effective_id, productProfile[0]?.id);

        const variationProfile = await sql<{ id: string }[]>`
          INSERT INTO shipping_profiles (
            variation_id,
            item_weight_grams,
            item_height_cm,
            item_width_cm,
            item_length_cm,
            package_weight_grams,
            package_height_cm,
            package_width_cm,
            package_length_cm,
            is_fragile
          )
          VALUES (
            ${defaultVariationId}, 520, 11, 13, 15, 680, 14, 16, 18, true
          )
          RETURNING id
        `;
        const overriddenProfile = await sql<{ effective_id: string }[]>`
          SELECT COALESCE(variation_profile.id, product_profile.id) AS effective_id
          FROM product_variations
          LEFT JOIN shipping_profiles AS variation_profile
            ON variation_profile.variation_id = product_variations.id
          LEFT JOIN shipping_profiles AS product_profile
            ON product_profile.product_id = product_variations.product_id
          WHERE product_variations.id = ${defaultVariationId}
        `;
        assert.equal(overriddenProfile[0]?.effective_id, variationProfile[0]?.id);

        const logisticsProductId = randomUUID();
        const logisticsVariationId = randomUUID();
        await sql`
          INSERT INTO products (id, name, slug, artist_id, price_in_cents)
          VALUES (
            ${logisticsProductId},
            'Logística inválida',
            ${`logistica-${logisticsProductId}`},
            ${artistId},
            1000
          )
        `;
        await sql`
          INSERT INTO product_variations (
            id, product_id, sku, available_quantity
          )
          VALUES (
            ${logisticsVariationId},
            ${logisticsProductId},
            ${`LOGISTICS-${logisticsVariationId.toUpperCase()}`},
            1
          )
        `;

        const baseInvalidShipping = {
          productId: logisticsProductId,
          variationId: logisticsVariationId,
        };
        await expectPostgresCode(
          sql`
            INSERT INTO shipping_profiles (
              product_id, variation_id,
              item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
              package_weight_grams, package_height_cm, package_width_cm,
              package_length_cm
            )
            VALUES (
              ${baseInvalidShipping.productId},
              ${baseInvalidShipping.variationId},
              100, 1, 1, 1, 100, 1, 1, 1
            )
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO shipping_profiles (
              product_id,
              item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
              package_weight_grams, package_height_cm, package_width_cm,
              package_length_cm
            )
            VALUES (${logisticsProductId}, 100, 0, 1, 1, 100, 1, 1, 1)
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO shipping_profiles (
              product_id,
              item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
              package_weight_grams, package_height_cm, package_width_cm,
              package_length_cm
            )
            VALUES (${logisticsProductId}, -1, 1, 1, 1, 100, 1, 1, 1)
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO shipping_profiles (
              product_id,
              item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
              package_weight_grams, package_height_cm, package_width_cm,
              package_length_cm
            )
            VALUES (${logisticsProductId}, 200, 1, 1, 1, 100, 1, 1, 1)
          `,
          "23514",
        );
        await expectPostgresCode(
          sql`
            INSERT INTO shipping_profiles (
              product_id,
              item_weight_grams, item_height_cm, item_width_cm, item_length_cm,
              package_weight_grams, package_height_cm, package_width_cm,
              package_length_cm, ships_separately, units_per_package
            )
            VALUES (${logisticsProductId}, 100, 1, 1, 1, 100, 1, 1, 1, true, 2)
          `,
          "23514",
        );

        const beforeUpdate = await sql<
          { created_at: string; updated_at: string }[]
        >`
          SELECT created_at, updated_at FROM artists WHERE id = ${artistId}
        `;
        assert.equal(
          Date.parse(beforeUpdate[0]?.created_at ?? ""),
          Date.parse(beforeUpdate[0]?.updated_at ?? ""),
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
        const afterUpdate = await sql<{ updated_at: string }[]>`
          UPDATE artists
          SET biography = 'Biografia atualizada'
          WHERE id = ${artistId}
          RETURNING updated_at
        `;
        assert.ok(
          Date.parse(afterUpdate[0]?.updated_at ?? "") >
            Date.parse(beforeUpdate[0]?.updated_at ?? ""),
        );
      });

      await t.test(
        "executa cadastro, verificação, sessão e recuperação no Better Auth",
        async () => {
          await resetIsolatedDatabase(sql);
          await runMigrations(runnerOptions());

          const database = drizzle({ client: sql, schema });
          const emailTransport = new MemoryAuthEmailTransport();
          const disabledAuth = createCollabAuth({
            database,
            baseURL: authBaseURL,
            secret: "collab-isolated-disabled-test-secret-32-chars",
            emailTransport,
          });
          const disabledEmail = `bloqueado-${randomUUID()}@example.com`;
          const disabledRegistration = await authRequest(
            disabledAuth,
            "/sign-up/email",
            {
              body: {
                name: "Cadastro Bloqueado",
                email: disabledEmail,
                password: "cadastro-publico-desabilitado-2026",
              },
            },
          );
          assert.notEqual(disabledRegistration.status, 200);
          const disabledUsers = await sql<{ total: number }[]>`
            SELECT count(*)::integer AS total FROM "user" WHERE email = ${disabledEmail}
          `;
          assert.equal(disabledUsers[0]?.total, 0);

          const auth = createCollabAuth({
            database,
            baseURL: authBaseURL,
            secret: "collab-isolated-test-secret-with-32-characters",
            emailTransport,
            publicSignupEnabled: true,
          });
          const email = `cliente-${randomUUID()}@example.com`;
          const password = "senha-segura-inicial-2026"; // gitleaks:allow -- fixture local, sem valor real.
          const newPassword = "senha-segura-atualizada-2026"; // gitleaks:allow -- fixture local, sem valor real.
          const incorrectPassword = "senha-incorreta-2026"; // gitleaks:allow -- fixture local, sem valor real.

          const invalidRegistration = await authRequest(
            auth,
            "/sign-up/email",
            {
              body: {
                name: "C",
                email: "invalido",
                password: "curta",
              },
            },
          );
          assert.notEqual(invalidRegistration.status, 200);

          const attemptedRoleEscalation = await authRequest(
            auth,
            "/sign-up/email",
            {
              body: {
                name: "Cliente Isolado",
                email,
                password,
                role: "ADMIN",
              },
            },
          );
          assert.equal(attemptedRoleEscalation.status, 400);

          const registration = await authRequest(auth, "/sign-up/email", {
            body: {
              name: "Cliente Isolado",
              email,
              password,
            },
          });
          assert.equal(registration.status, 200);
          assert.equal(emailTransport.messages.length, 1);
          assert.equal(
            emailTransport.messages[0]?.purpose,
            "email-verification",
          );

          const users = await sql<
            { id: string; email_verified: boolean; role: string }[]
          >`
            SELECT id, email_verified, role
            FROM "user"
            WHERE email = ${email}
          `;
          const createdUser = users[0];
          assert.ok(createdUser);
          assert.match(
            createdUser.id,
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
          );
          assert.equal(createdUser.email_verified, false);
          assert.equal(createdUser.role, "CUSTOMER");

          const credentials = await sql<
            { password: string | null; provider_id: string }[]
          >`
            SELECT password, provider_id
            FROM account
            WHERE user_id = ${createdUser.id}
          `;
          assert.equal(credentials[0]?.provider_id, "credential");
          assert.ok(credentials[0]?.password);
          assert.notEqual(credentials[0]?.password, password);

          const unverifiedLogin = await authRequest(auth, "/sign-in/email", {
            body: { email, password },
          });
          assert.notEqual(unverifiedLogin.status, 200);

          const verificationURL = emailTransport.messages[0]?.actionUrl;
          assert.ok(verificationURL);
          const verification = await auth.handler(
            new Request(verificationURL, {
              method: "GET",
              headers: authTestHeaders,
            }),
          );
          assert.ok(verification.status < 400);
          const verifiedUsers = await sql<{ email_verified: boolean }[]>`
            SELECT email_verified FROM "user" WHERE id = ${createdUser.id}
          `;
          assert.equal(verifiedUsers[0]?.email_verified, true);

          const invalidLogin = await authRequest(auth, "/sign-in/email", {
            body: { email, password: incorrectPassword },
          });
          assert.notEqual(invalidLogin.status, 200);
          assert.doesNotMatch(await invalidLogin.text(), new RegExp(email, "u"));

          const login = await authRequest(auth, "/sign-in/email", {
            body: { email, password, rememberMe: true },
          });
          assert.equal(login.status, 200);
          const firstCookie = readSessionCookie(login);
          const activeSession = await authRequest(auth, "/get-session", {
            method: "GET",
            cookie: firstCookie,
          });
          const activeSessionData = (await activeSession.json()) as {
            user?: { id?: string; role?: string };
          } | null;
          assert.equal(activeSessionData?.user?.id, createdUser.id);
          assert.equal(activeSessionData?.user?.role, "CUSTOMER");

          const forbiddenAdmin = await authRequest(
            auth,
            "/admin/list-users",
            {
              method: "GET",
              cookie: firstCookie,
            },
          );
          assert.equal(forbiddenAdmin.status, 403);

          emailTransport.clear();
          const unknownRecovery = await authRequest(
            auth,
            "/request-password-reset",
            {
              body: {
                email: `inexistente-${randomUUID()}@example.com`,
                redirectTo: "/redefinir-senha",
              },
            },
          );
          assert.equal(unknownRecovery.status, 200);
          const unknownRecoveryBody = await unknownRecovery.text();
          assert.equal(emailTransport.messages.length, 0);

          const recovery = await authRequest(
            auth,
            "/request-password-reset",
            {
              body: { email, redirectTo: "/redefinir-senha" },
            },
          );
          assert.equal(recovery.status, 200);
          assert.equal(await recovery.text(), unknownRecoveryBody);
          const resetActionURL = emailTransport.messages.find(
            (message) => message.purpose === "password-reset",
          )?.actionUrl;
          assert.ok(resetActionURL);
          const resetRedirect = await auth.handler(
            new Request(resetActionURL, {
              method: "GET",
              headers: authTestHeaders,
            }),
          );
          assert.ok(resetRedirect.status >= 300 && resetRedirect.status < 400);
          const resetLocation = resetRedirect.headers.get("location");
          assert.ok(resetLocation);
          const resetToken = new URL(resetLocation, authBaseURL).searchParams.get(
            "token",
          );
          assert.ok(resetToken);
          await sql`
            UPDATE verification
            SET expires_at = now() - interval '1 minute'
            WHERE identifier = ${`reset-password:${resetToken}`}
          `;
          const expiredReset = await authRequest(auth, "/reset-password", {
            body: { newPassword, token: resetToken },
          });
          assert.notEqual(expiredReset.status, 200);

          emailTransport.clear();
          const renewedRecovery = await authRequest(
            auth,
            "/request-password-reset",
            {
              body: { email, redirectTo: "/redefinir-senha" },
            },
          );
          assert.equal(renewedRecovery.status, 200);
          const renewedActionURL = emailTransport.messages.find(
            (message) => message.purpose === "password-reset",
          )?.actionUrl;
          assert.ok(renewedActionURL);
          const renewedRedirect = await auth.handler(
            new Request(renewedActionURL, {
              method: "GET",
              headers: authTestHeaders,
            }),
          );
          const renewedLocation = renewedRedirect.headers.get("location");
          assert.ok(renewedLocation);
          const renewedResetToken = new URL(
            renewedLocation,
            authBaseURL,
          ).searchParams.get("token");
          assert.ok(renewedResetToken);
          const reset = await authRequest(auth, "/reset-password", {
            body: { newPassword, token: renewedResetToken },
          });
          assert.equal(reset.status, 200);
          const reusedReset = await authRequest(auth, "/reset-password", {
            body: { newPassword, token: renewedResetToken },
          });
          assert.notEqual(reusedReset.status, 200);

          const revokedSession = await authRequest(auth, "/get-session", {
            method: "GET",
            cookie: firstCookie,
          });
          assert.equal(await revokedSession.json(), null);

          const loginAfterReset = await authRequest(auth, "/sign-in/email", {
            body: { email, password: newPassword },
          });
          assert.equal(loginAfterReset.status, 200);
          const expiringCookie = readSessionCookie(loginAfterReset);
          await sql`
            UPDATE session
            SET expires_at = now() - interval '1 minute'
            WHERE user_id = ${createdUser.id}
          `;
          const expiredSession = await authRequest(auth, "/get-session", {
            method: "GET",
            cookie: expiringCookie,
          });
          assert.equal(await expiredSession.json(), null);

          const finalLogin = await authRequest(auth, "/sign-in/email", {
            body: { email, password: newPassword },
          });
          const logoutCookie = readSessionCookie(finalLogin);
          const logout = await authRequest(auth, "/sign-out", {
            cookie: logoutCookie,
          });
          assert.equal(logout.status, 200);
          const loggedOutSession = await authRequest(auth, "/get-session", {
            method: "GET",
            cookie: logoutCookie,
          });
          assert.equal(await loggedOutSession.json(), null);

          const addressId = randomUUID();
          await sql`
            INSERT INTO customer_addresses (
              id, user_id, label, recipient_name, postal_code, street,
              number, neighborhood, city, state_code
            ) VALUES (
              ${addressId}, ${createdUser.id}, 'Casa', 'Cliente Isolado',
              '28616000', 'Rua de Teste', '10', 'Centro', 'Lumiar', 'RJ'
            )
          `;
          await sql`DELETE FROM "user" WHERE id = ${createdUser.id}`;
          const orphanAddresses = await sql<{ total: number }[]>`
            SELECT count(*)::integer AS total
            FROM customer_addresses
            WHERE id = ${addressId}
          `;
          assert.equal(orphanAddresses[0]?.total, 0);
        },
      );

      await t.test(
        "trata verificação expirada, reenvio e reutilização sem privilégio",
        async () => {
          await resetIsolatedDatabase(sql);
          await runMigrations(runnerOptions());

          const database = drizzle({ client: sql, schema });
          const emailTransport = new MemoryAuthEmailTransport();
          const auth = createCollabAuth({
            database,
            baseURL: authBaseURL,
            secret: "collab-short-lived-token-test-secret-32-chars",
            emailTransport,
            publicSignupEnabled: true,
            tokenExpiresInSeconds: 3,
          });
          const email = `token-${randomUUID()}@example.com`;
          const registration = await authRequest(auth, "/sign-up/email", {
            body: {
              name: "Cliente Token",
              email,
              password: "token-temporario-teste-2026",
            },
          });
          assert.equal(registration.status, 200);
          const expiredVerificationURL = emailTransport.messages[0]?.actionUrl;
          assert.ok(expiredVerificationURL);

          await new Promise((resolve) => setTimeout(resolve, 3_100));
          const expiredVerification = await auth.handler(
            new Request(expiredVerificationURL, {
              method: "GET",
              headers: authTestHeaders,
            }),
          );
          assert.ok(
            expiredVerification.status >= 300 &&
              expiredVerification.status < 400,
          );
          assert.match(
            expiredVerification.headers.get("location") ?? "",
            /error=TOKEN_EXPIRED/u,
          );
          const unverified = await sql<{ email_verified: boolean }[]>`
            SELECT email_verified FROM "user" WHERE email = ${email}
          `;
          assert.equal(unverified[0]?.email_verified, false);

          emailTransport.clear();
          const resend = await authRequest(
            auth,
            "/send-verification-email",
            {
              body: { email, callbackURL: "/verificar-email" },
            },
          );
          assert.equal(resend.status, 200);
          assert.equal(emailTransport.messages.length, 1);
          const freshVerificationURL = emailTransport.messages[0]?.actionUrl;
          assert.ok(freshVerificationURL);
          const freshVerification = await auth.handler(
            new Request(freshVerificationURL, {
              method: "GET",
              headers: authTestHeaders,
            }),
          );
          assert.ok(
            freshVerification.status >= 300 && freshVerification.status < 400,
          );

          const reuse = await auth.handler(
            new Request(freshVerificationURL, {
              method: "GET",
              headers: authTestHeaders,
            }),
          );
          assert.ok(reuse.status >= 300 && reuse.status < 400);
          const protectedUser = await sql<
            { email_verified: boolean; role: string }[]
          >`
            SELECT email_verified, role FROM "user" WHERE email = ${email}
          `;
          assert.deepEqual(protectedUser[0], {
            email_verified: true,
            role: "CUSTOMER",
          });
          const sessions = await sql<{ total: number }[]>`
            SELECT count(*)::integer AS total FROM session
          `;
          assert.equal(sessions[0]?.total, 0);
        },
      );

      await t.test(
        "protege perfil e endereços por proprietário em operações concorrentes",
        async () => {
          await resetIsolatedDatabase(sql);
          await runMigrations(runnerOptions());

          const database = drizzle({ client: sql, schema });
          const customerId = randomUUID();
          const otherCustomerId = randomUUID();
          const customerEmail = `account-${customerId}@example.com`;
          await sql`
            INSERT INTO "user" (id, name, email, email_verified, role)
            VALUES
              (${customerId}, 'Cliente Endereço', ${customerEmail}, true, 'CUSTOMER'),
              (${otherCustomerId}, 'Outro Cliente', ${`account-${otherCustomerId}@example.com`}, true, 'CUSTOMER')
          `;

          const homeInput = {
            label: "Casa",
            recipientName: "Cliente Endereço",
            postalCode: "28616000",
            street: "Rua Principal",
            number: "10",
            complement: null,
            neighborhood: "Centro",
            city: "Lumiar",
            stateCode: "RJ",
            isDefault: false,
          };
          const home = await createCustomerAddress(
            database,
            customerId,
            homeInput,
          );
          assert.equal(home.isDefault, true);

          await assert.rejects(
            updateCustomerAddress(
              database,
              otherCustomerId,
              home.id,
              homeInput,
            ),
            (error) =>
              error instanceof CustomerAccountOperationError &&
              error.code === "NOT_FOUND",
          );
          await assert.rejects(
            deleteCustomerAddress(database, otherCustomerId, home.id),
            (error) =>
              error instanceof CustomerAccountOperationError &&
              error.code === "NOT_FOUND",
          );

          const [work, studio] = await Promise.all([
            createCustomerAddress(database, customerId, {
              ...homeInput,
              label: "Trabalho",
              number: "20",
              isDefault: true,
            }),
            createCustomerAddress(database, customerId, {
              ...homeInput,
              label: "Ateliê",
              number: "30",
              isDefault: true,
            }),
          ]);
          const afterConcurrentCreates = await listCustomerAddresses(
            database,
            customerId,
          );
          assert.equal(afterConcurrentCreates.length, 3);
          assert.equal(
            afterConcurrentCreates.filter((address) => address.isDefault).length,
            1,
          );

          await setDefaultCustomerAddress(database, customerId, home.id);
          await deleteCustomerAddress(database, customerId, home.id);
          const afterDefaultDeletion = await listCustomerAddresses(
            database,
            customerId,
          );
          assert.equal(afterDefaultDeletion.length, 2);
          assert.equal(
            afterDefaultDeletion.filter((address) => address.isDefault).length,
            1,
          );

          const duplicateInput = {
            ...homeInput,
            label: "Recepção",
            number: "40",
          };
          const duplicates = await Promise.allSettled([
            createCustomerAddress(database, customerId, duplicateInput),
            createCustomerAddress(database, customerId, duplicateInput),
          ]);
          assert.deepEqual(
            duplicates.map((result) => result.status).sort(),
            ["fulfilled", "rejected"],
          );
          assert.ok(
            duplicates.some(
              (result) =>
                result.status === "rejected" &&
                result.reason instanceof CustomerAccountOperationError &&
                result.reason.code === "DUPLICATE",
            ),
          );

          await updateCustomerAddress(database, customerId, work.id, {
            ...homeInput,
            label: "Escritório",
            number: "21",
            isDefault: true,
          });
          const deliveryOptions = await listDeliveryAddressOptions(
            database,
            customerId,
          );
          assert.equal(deliveryOptions.every((address) => address.deliveryReady), true);
          assert.equal(
            deliveryOptions.filter((address) => address.isDefault).length,
            1,
          );
          assert.equal(deliveryOptions.some((address) => address.id === studio.id), true);

          const profile = await updateCustomerProfile(database, customerId, {
            name: "Cliente Atualizada",
          });
          assert.equal(profile.name, "Cliente Atualizada");
          const protectedFields = await sql<
            { email: string; email_verified: boolean; role: string }[]
          >`
            SELECT email, email_verified, role FROM "user" WHERE id = ${customerId}
          `;
          assert.deepEqual(protectedFields[0], {
            email: customerEmail,
            email_verified: true,
            role: "CUSTOMER",
          });
        },
      );

      await t.test(
        "executa CRUD administrativo com integridade e autorização em banco isolado",
        { only: catalogOnly },
        async () => {
          await resetIsolatedDatabase(sql);
          await runMigrations(runnerOptions());

          const database = drizzle({ client: sql, schema });
          const artist = await createArtist(database, {
            artisticName: "Ateliê de Integração",
            biography: "Artista criada exclusivamente no banco descartável.",
            photoPath: null,
            instagramHandle: "atelie.integracao",
            isActive: true,
          });
          assert.ok(artist);
          const parent = await createCategory(database, {
            name: "Casa",
            slug: "casa-integracao",
            description: null,
            parentId: null,
            displayOrder: 0,
          });
          const child = await createCategory(database, {
            name: "Cerâmica",
            slug: "ceramica-integracao",
            description: null,
            parentId: parent?.id ?? null,
            displayOrder: 1,
          });
          assert.ok(parent && child);

          const product = await createProduct(database, {
            name: "Vaso de Integração",
            slug: "vaso-integracao",
            description: "Vaso autoral usado somente no teste descartável.",
            artistId: artist.id,
            categoryIds: [child.id],
            material: "Cerâmica",
            productionTechnique: "Modelagem manual",
            priceInCents: 24_900,
            publicationStatus: "draft",
          });
          assert.ok(product);
          const draftProduct = await createProduct(database, {
            name: "Rascunho de Integração",
            slug: "rascunho-integracao",
            description: null,
            artistId: artist.id,
            categoryIds: [child.id],
            material: null,
            productionTechnique: null,
            priceInCents: 0,
            publicationStatus: "draft",
          });
          assert.ok(draftProduct);
          const draftPreview = await getPersistedProductPreviewById(
            database,
            draftProduct.id,
          );
          assert.equal(draftPreview?.publicationStatus, "draft");
          assert.equal(draftPreview?.priceInCents, null);
          assert.ok(draftPreview?.publicationBlockers.length);
          assert.equal(
            (
              await listPersistedPublishedProducts(database)
            ).some((item) => item.id === draftProduct.id),
            false,
          );
          await assert.rejects(
            createProduct(database, {
              name: "Slug duplicado",
              slug: "vaso-integracao",
              description: null,
              artistId: artist.id,
              categoryIds: [child.id],
              material: null,
              productionTechnique: null,
              priceInCents: 1_000,
              publicationStatus: "draft",
            }),
            (error) =>
              error instanceof AdminOperationError && error.code === "CONFLICT",
          );

          const variation = await createVariation(database, {
            productId: product.id,
            sku: "VASO-INTEGRACAO-01",
            color: "Barro",
            size: "Único",
            availableQuantity: 3,
            specificPriceInCents: null,
            isActive: true,
            isDefault: true,
          });
          assert.ok(variation);
          const productImage = await addProductImageMetadata(database, {
            productId: product.id,
            filePath: `catalog/${product.id}/vaso.webp`,
            altText: "Vaso de integração sobre fundo neutro",
            displayOrder: 0,
            isPrimary: true,
          });
          await upsertShippingProfile(database, {
            productId: product.id,
            variationId: null,
            itemWeightGrams: 500,
            itemHeightCm: 20,
            itemWidthCm: 12,
            itemLengthCm: 12,
            packageWeightGrams: 650,
            packageHeightCm: 24,
            packageWidthCm: 16,
            packageLengthCm: 16,
            isFragile: true,
            shipsSeparately: true,
            unitsPerPackage: 1,
          });
          await assert.rejects(
            setProductPublicationStatus(database, product.id, "published"),
            (error) =>
              error instanceof AdminOperationError &&
              error.code === "INVALID_INPUT",
          );
          const financialActorId = randomUUID();
          await sql`
            INSERT INTO "user" (id, name, email, email_verified, role)
            VALUES (${financialActorId}, 'Admin Financeiro Teste', ${`finance-admin-${financialActorId}@example.com`}, true, 'ADMIN')
          `;
          const draftImage = await addProductImageMetadata(database, {
            productId: draftProduct.id,
            filePath: `catalog/${draftProduct.id}/rascunho.webp`,
            altText: "Imagem sintética de rascunho",
            displayOrder: 0,
            isPrimary: true,
          });
          const draftAsset = await attachReadyProductMedia(sql, {
            productId: draftProduct.id,
            productImageId: draftImage.id,
            actorUserId: financialActorId,
          });
          const { readMediaVariant } = await import("@/lib/server/media/repository");
          const publicMedia = (assetId: string) =>
            readMediaVariant({ assetId, kind: "gallery", access: "public" }, database);
          const adminMedia = (assetId: string) =>
            readMediaVariant({ assetId, kind: "gallery", access: "admin" }, database);
          assert.equal(await publicMedia(draftAsset), null);
          assert.ok(await adminMedia(draftAsset));
          const privatePreview = await getPersistedProductPreviewById(database, draftProduct.id);
          assert.equal(privatePreview?.images[0]?.src, `/media/admin/${draftAsset}/gallery`);
          const publicAsset = await attachReadyProductMedia(sql, {
            productId: product.id,
            productImageId: productImage.id,
            actorUserId: financialActorId,
          });
          const policy = await createFinancialPolicy(
            database,
            {
              code: "COLLAB_TEST_POLICY",
              version: 1,
              effectiveFrom: new Date(Date.now() - 86_400_000),
              effectiveUntil: null,
              source: "Política exclusiva do PostgreSQL descartável",
              approve: true,
            },
            financialActorId,
          );
          const paymentRule = await createFinancialChargeRule(
            database,
            {
              kind: "payment_fee",
              name: "Taxa descartável",
              paymentMethod: "pix",
              percentageBasisPoints: 500,
              fixedAmountInCents: 0,
              incidenceBase: "final_merchandise",
              applicationScope: "per_item",
              effectiveFrom: new Date(Date.now() - 86_400_000),
              effectiveUntil: null,
              source: "Condição exclusiva do teste isolado",
              approve: true,
            },
            financialActorId,
          );
          const taxRule = await createFinancialChargeRule(
            database,
            {
              kind: "tax",
              name: "Tributo zero descartável",
              paymentMethod: null,
              percentageBasisPoints: 0,
              fixedAmountInCents: 0,
              incidenceBase: "commercial_base",
              applicationScope: "per_item",
              effectiveFrom: new Date(Date.now() - 86_400_000),
              effectiveUntil: null,
              source: "Hipótese zero exclusiva do teste isolado",
              approve: true,
            },
            financialActorId,
          );
          const expiredPaymentRule = await createFinancialChargeRule(
            database,
            {
              kind: "payment_fee",
              name: "Taxa descartável vencida",
              paymentMethod: "pix",
              percentageBasisPoints: 400,
              fixedAmountInCents: 0,
              incidenceBase: "final_merchandise",
              applicationScope: "per_item",
              effectiveFrom: new Date(Date.now() - 172_800_000),
              effectiveUntil: new Date(Date.now() - 86_400_000),
              source: "Regra vencida exclusiva do teste isolado",
              approve: true,
            },
            financialActorId,
          );
          await expectPostgresCode(
            sql`
              INSERT INTO product_financial_costs (
                variation_id, policy_id, artist_cost_in_cents,
                commercial_addition_in_cents, owner_share_in_cents,
                organizer_share_in_cents, rounding_residual_in_cents,
                commercial_base_in_cents, calculation_version
              ) VALUES (
                ${variation.id}, ${policy.id}, 10000,
                5000, 2500, 2500, 0, 15000, 'invalid-split-probe'
              )
            `,
            "23514",
          );
          await assert.rejects(
            saveProductFinancialPricing(
              database,
              {
                productId: product.id,
                variationId: null,
                artistCostInCents: 10_000,
                policyId: policy.id,
                paymentMethod: "pix",
                paymentFeeRuleId: expiredPaymentRule.id,
                taxRuleId: taxRule.id,
                isDefault: true,
              },
              financialActorId,
            ),
            (error) =>
              error instanceof AdminOperationError &&
              error.code === "INVALID_INPUT",
          );
          const financial = await saveProductFinancialPricing(
            database,
            {
              productId: product.id,
              variationId: null,
              artistCostInCents: 10_000,
              policyId: policy.id,
              paymentMethod: "pix",
              paymentFeeRuleId: paymentRule.id,
              taxRuleId: taxRule.id,
              isDefault: true,
            },
            financialActorId,
          );
          assert.ok(financial.scenario);
          await validateProductPricingScenario(
            database,
            financial.scenario.id,
            financialActorId,
          );
          const auditRows = await sql<{ id: string }[]>`
            SELECT id
            FROM financial_audit_events
            WHERE actor_user_id = ${financialActorId}
            ORDER BY created_at
          `;
          assert.ok(auditRows.length >= 6);
          const auditEventId = auditRows[0]?.id;
          assert.ok(auditEventId);
          await expectPostgresCode(
            sql`
              UPDATE financial_audit_events
              SET action = action || '.tamper'
              WHERE id = ${auditEventId}
            `,
            "23514",
          );
          await expectPostgresCode(
            sql`
              UPDATE product_financial_costs
              SET artist_cost_in_cents = artist_cost_in_cents + 1
              WHERE id = ${financial.cost.id}
            `,
            "23514",
          );
          await expectPostgresCode(
            sql`
              DELETE FROM financial_audit_events
              WHERE entity_id = ${financial.cost.id}
            `,
            "23514",
          );
          await sql`
            UPDATE product_variations
            SET specific_price_in_cents = 25000
            WHERE id = ${variation.id}
          `;
          await setProductPublicationStatus(database, product.id, "published");
          const unpricedVariationProduct = await getPersistedProductListingBySlug(
            database,
            product.slug,
          );
          assert.equal(unpricedVariationProduct?.id, product.id);
          assert.equal(unpricedVariationProduct.variations.length, 0);
          await sql`
            UPDATE product_variations
            SET specific_price_in_cents = NULL
            WHERE id = ${variation.id}
          `;
          await setProductPublicationStatus(database, product.id, "published");
          assert.ok(await publicMedia(publicAsset));
          const published = await getProductDetail(database, product.id);
          assert.equal(published?.product.publicationStatus, "published");
          assert.equal(published?.images.length, 1);
          assert.ok(published?.shippingProfile);

          const secondProduct = await createProduct(database, {
            name: "Azulejo de Integração",
            slug: "azulejo-integracao",
            description: "Azulejo autoral usado somente no teste descartável.",
            artistId: artist.id,
            categoryIds: [child.id],
            material: "Cerâmica",
            productionTechnique: "Pintura manual",
            priceInCents: 0,
            publicationStatus: "draft",
          });
          assert.ok(secondProduct);
          await createVariation(database, {
            productId: secondProduct.id,
            sku: "AZULEJO-INTEGRACAO-01",
            color: "Azul",
            size: "Único",
            availableQuantity: 0,
            specificPriceInCents: null,
            isActive: true,
            isDefault: true,
          });
          const secondProductImage = await addProductImageMetadata(database, {
            productId: secondProduct.id,
            filePath: `catalog/${secondProduct.id}/azulejo.webp`,
            altText: "Azulejo de integração sobre fundo neutro",
            displayOrder: 0,
            isPrimary: true,
          });
          const secondAsset = await attachReadyProductMedia(sql, {
            productId: secondProduct.id,
            productImageId: secondProductImage.id,
            actorUserId: financialActorId,
          });
          const secondFinancial = await saveProductFinancialPricing(
            database,
            {
              productId: secondProduct.id,
              variationId: null,
              artistCostInCents: 20_000,
              policyId: policy.id,
              paymentMethod: "pix",
              paymentFeeRuleId: paymentRule.id,
              taxRuleId: taxRule.id,
              isDefault: true,
            },
            financialActorId,
          );
          assert.ok(secondFinancial.scenario);
          await validateProductPricingScenario(
            database,
            secondFinancial.scenario.id,
            financialActorId,
          );
          await setProductPublicationStatus(
            database,
            secondProduct.id,
            "published",
          );

          const publicItems = await listPersistedPublishedProducts(database);
          assert.deepEqual(
            new Set(publicItems.map((item) => item.id)),
            new Set([product.id, secondProduct.id]),
          );
          assert.deepEqual(
            new Set((await listPersistedProductListings(database, artist.id)).map(({ id }) => id)),
            new Set([product.id, secondProduct.id]),
          );
          assert.equal(await getPersistedProductListingBySlug(database, draftProduct.slug), null);
          assert.ok(await publicMedia(secondAsset));
          assert.equal("artistCostInCents" in publicItems[0], false);
          assert.equal("ownerShareInCents" in publicItems[0], false);
          assert.equal("organizerShareInCents" in publicItems[0], false);
          assert.equal("expectedTaxInCents" in publicItems[0], false);

          const searchBase = {
            query: "",
            category: null,
            artist: null,
            availability: "all" as const,
            sort: "newest" as const,
            page: 1,
            pageSize: 12,
          };
          const searched = await searchPersistedPublishedProducts(database, {
            ...searchBase,
            query: "Vaso",
          });
          assert.deepEqual(
            searched.rows.map((item) => item.id),
            [product.id],
          );
          const parentCategoryProducts =
            await searchPersistedPublishedProducts(database, {
              ...searchBase,
              category: parent.slug,
            });
          assert.equal(parentCategoryProducts.total, 2);
          const categoryListings = await searchPersistedProductListings(database, {
            ...searchBase,
            category: parent.slug,
          });
          assert.equal(categoryListings.total, 2);
          assert.deepEqual(
            new Set(categoryListings.rows.map(({ id }) => id)),
            new Set([product.id, secondProduct.id]),
          );
          const artistProducts = await searchPersistedPublishedProducts(
            database,
            { ...searchBase, artist: artist.id },
          );
          assert.equal(artistProducts.total, 2);
          const inStock = await searchPersistedPublishedProducts(database, {
            ...searchBase,
            availability: "in-stock",
          });
          assert.deepEqual(inStock.rows.map((item) => item.id), [product.id]);
          const outOfStock = await searchPersistedPublishedProducts(database, {
            ...searchBase,
            availability: "out-of-stock",
          });
          assert.deepEqual(outOfStock.rows.map((item) => item.id), [secondProduct.id]);
          const byPrice = await searchPersistedPublishedProducts(database, {
            ...searchBase,
            sort: "price-asc",
          });
          assert.deepEqual(
            byPrice.rows.map((item) => item.id),
            [product.id, secondProduct.id],
          );
          const firstPage = await searchPersistedPublishedProducts(database, {
            ...searchBase,
            sort: "name-asc",
            pageSize: 1,
          });
          assert.equal(firstPage.total, 2);
          assert.equal(firstPage.totalPages, 2);
          assert.deepEqual(firstPage.rows.map((item) => item.id), [secondProduct.id]);

          const publicDetail = await getPersistedPublishedProductBySlug(
            database,
            product.slug,
          );
          assert.equal(publicDetail?.priceInCents, published?.product.priceInCents);
          assert.equal(publicDetail?.availableQuantity, 3);
          assert.equal(publicDetail?.variations.length, 1);
          assert.ok(
            publicDetail?.images.every((image) =>
              image.src?.match(/^\/media\/public\/[0-9a-f-]{36}\/gallery$/u),
            ),
          );
          assert.equal("artistCostInCents" in (publicDetail ?? {}), false);
          assert.equal(
            await getPersistedPublishedProductBySlug(database, "inexistente"),
            null,
          );

          const visibleCategories = await listPersistedVisibleCategories(database);
          assert.equal(
            visibleCategories.find((item) => item.id === parent.id)?.productCount,
            2,
          );
          assert.equal(
            visibleCategories.find((item) => item.id === child.id)?.parentId,
            parent.id,
          );
          const publicArtist = await getPersistedActiveArtistBySegment(
            database,
            artist.id,
          );
          assert.equal(publicArtist?.productCount, 2);

          await setProductPublicationStatus(
            database,
            secondProduct.id,
            "archived",
          );
          assert.equal(await getPersistedProductListingBySlug(database, secondProduct.slug), null);
          assert.equal(await publicMedia(secondAsset), null);
          assert.ok(await adminMedia(secondAsset));
          assert.deepEqual(
            (await listPersistedPublishedProducts(database)).map((item) => item.id),
            [product.id],
          );

          const editedVariation = await updateVariation(
            database,
            variation.id,
            {
              productId: product.id,
              sku: variation.sku,
              color: "Terracota",
              size: variation.size,
              availableQuantity: 999,
              specificPriceInCents: null,
              isActive: true,
              isDefault: true,
            },
          );
          assert.equal(editedVariation?.color, "Terracota");
          assert.equal(editedVariation?.availableQuantity, 3);

          const updatedStock = await updateVariationStock(database, {
            variationId: variation.id,
            availableQuantity: 2,
            expectedAvailableQuantity: editedVariation?.availableQuantity ?? 3,
            expectedUpdatedAt: editedVariation?.updatedAt ?? variation.updatedAt,
          });
          assert.equal(updatedStock.availableQuantity, 2);
          await assert.rejects(
            updateVariationStock(database, {
              variationId: variation.id,
              availableQuantity: 1,
              expectedAvailableQuantity: editedVariation?.availableQuantity ?? 3,
              expectedUpdatedAt: editedVariation?.updatedAt ?? variation.updatedAt,
            }),
            (error) =>
              error instanceof AdminOperationError && error.code === "CONFLICT",
          );

          await assert.rejects(
            updateCategory(database, parent.id, {
              name: parent.name,
              slug: parent.slug,
              description: parent.description,
              parentId: child.id,
              displayOrder: parent.displayOrder,
            }),
            (error) => error instanceof AdminOperationError,
          );
          await assert.rejects(
            deleteCategory(database, child.id),
            (error) =>
              error instanceof AdminOperationError &&
              error.code === "RELATION_PROTECTED",
          );
          await setArtistActive(database, artist.id, false);
          assert.equal(
            await getPersistedActiveArtistBySegment(database, artist.id),
            null,
          );
          assert.ok(await getProductDetail(database, product.id));
          await setProductPublicationStatus(database, product.id, "archived");
          assert.equal(
            (await listPersistedPublishedProducts(database)).length,
            0,
          );

          const emailTransport = new MemoryAuthEmailTransport();
          const auth = createCollabAuth({
            database,
            baseURL: authBaseURL,
            secret: "collab-admin-isolated-test-secret-32-chars",
            emailTransport,
            publicSignupEnabled: false,
          });
          const adminEmail = `admin-isolado-${randomUUID()}@example.com`;
          const adminPassword = "admin-isolado-teste-2026"; // gitleaks:allow -- fixture local, sem valor real.
          const adminIpAddress = "192.0.2.77";
          const provisioned = await auth.api.createUser({
            body: {
              name: "Admin Isolado",
              email: adminEmail,
              password: adminPassword,
              role: "ADMIN",
              data: {
                emailVerified: true,
                banned: false,
                banReason: null,
                banExpires: null,
              },
            },
          });
          assert.equal(provisioned.user.role, "ADMIN");
          assert.equal(provisioned.user.emailVerified, true);
          const login = await authRequest(auth, "/sign-in/email", {
            body: { email: adminEmail, password: adminPassword },
            ipAddress: adminIpAddress,
          });
          assert.equal(login.status, 200);
          const adminResponse = await authRequest(auth, "/admin/list-users", {
            method: "GET",
            cookie: readSessionCookie(login),
            ipAddress: adminIpAddress,
          });
          assert.equal(adminResponse.status, 200);
        },
      );

      await t.test(
        financeOnly
          ? "precifica o site pela regra 60/20/20 e concilia a liquidação simulada do Mercado Pago"
          : "liga conta, frete simulado, última unidade, webhook, entrega e conciliação",
        { only: journeyOnly || financeOnly },
        async () => {
          await resetIsolatedDatabase(sql);
          await runMigrations(runnerOptions());
          const database = drizzle({ client: sql, schema });
          const sessionSecret = randomBytes(32).toString("base64url");
          const transport = new MemoryAuthEmailTransport();
          const auth = createCollabAuth({
            database,
            baseURL: authBaseURL,
            secret: sessionSecret,
            emailTransport: transport,
            publicSignupEnabled: false,
            secureCookies: true,
          });
          async function fixtureAccount(name: string, role: "ADMIN" | "CUSTOMER", ipAddress: string) {
            const email = `order-${randomUUID()}@example.invalid`;
            const password = randomBytes(32).toString("base64url");
            const { user } = await auth.api.createUser({
              body: { name, email, password, role, data: { emailVerified: true } },
            });
            if (financeOnly) return { id: user.id, cookie: "" };
            const response = await authRequest(auth, "/sign-in/email", { body: { email, password }, ipAddress });
            assert.equal(response.status, 200);
            return { id: user.id, cookie: readSessionCookie(response) };
          }
          const customer = await fixtureAccount("Cliente Pedido", "CUSTOMER", "192.0.2.21");
          const other = await fixtureAccount("Outro Cliente", "CUSTOMER", "192.0.2.22");
          const admin = await fixtureAccount("Admin Pedido", "ADMIN", "192.0.2.23");
          if (!financeOnly) {
            assert.equal((await authRequest(auth, "/admin/list-users", { method: "GET", cookie: customer.cookie })).status, 403);
            assert.equal((await authRequest(auth, "/admin/list-users", { method: "GET", cookie: admin.cookie })).status, 200);
          }
          const customerId = customer.id, otherCustomerId = other.id, adminId = admin.id;
          async function addressFor(account: typeof customer, recipientName: string, street: string) {
            await createCustomerAddress(database, account.id, {
              label: "Casa", recipientName, postalCode: "28616000", street,
              number: "10", complement: null, neighborhood: "Centro", city: "Lumiar", stateCode: "RJ", isDefault: true,
            });
            const selected = (await listDeliveryAddressOptions(database, account.id)).find(({ isDefault }) => isDefault);
            assert.ok(selected?.id);
            return selected.id;
          }
          const addressId = await addressFor(customer, "Cliente Pedido", "Rua Original");
          const otherAddressId = await addressFor(other, "Outro Cliente", "Rua Vizinha");

          const artist = await createArtist(database, {
            artisticName: "Artista Pedido Isolado",
            biography: "Fixture sintética exclusiva do banco descartável.",
            photoPath: null,
            instagramHandle: null,
            isActive: true,
          });
          const category = await createCategory(database, {
            name: "Pedidos Isolados",
            slug: "pedidos-isolados",
            description: null,
            parentId: null,
            displayOrder: 0,
          });
          const product = await createProduct(database, {
            name: "Peça para Pedido Isolado",
            slug: "peca-pedido-isolado",
            description: "Produto sintético usado somente no PostgreSQL descartável.",
            artistId: artist.id,
            categoryIds: [category.id],
            material: "Cerâmica",
            productionTechnique: "Modelagem manual",
            priceInCents: 0,
            publicationStatus: "draft",
          });
          const variation = await createVariation(database, {
            productId: product.id,
            sku: "ORDER-ISOLATED-01",
            color: "Vinho",
            size: "Único",
            availableQuantity: 3,
            specificPriceInCents: null,
            isActive: true,
            isDefault: true,
          });
          const image = await addProductImageMetadata(database, {
            productId: product.id,
            filePath: `catalog/${product.id}/order.webp`,
            altText: "Peça sintética para teste isolado de pedido",
            displayOrder: 0,
            isPrimary: true,
          });
          await attachReadyProductMedia(sql, {
            productId: product.id,
            productImageId: image.id,
            actorUserId: adminId,
          });
          await upsertShippingProfile(database, {
            productId: product.id,
            variationId: null,
            itemWeightGrams: 500,
            itemHeightCm: 12,
            itemWidthCm: 12,
            itemLengthCm: 12,
            packageWeightGrams: 650,
            packageHeightCm: 16,
            packageWidthCm: 16,
            packageLengthCm: 16,
            isFragile: false,
            shipsSeparately: false,
            unitsPerPackage: 1,
          });
          const policy = await createFinancialPolicy(
            database,
            {
              code: "ORDER_TEST_POLICY",
              version: 1,
              effectiveFrom: new Date(Date.now() - 86_400_000),
              effectiveUntil: null,
              source: "Política sintética para pedido isolado",
              approve: true,
            },
            adminId,
          );
          const paymentRule = await createFinancialChargeRule(
            database,
            {
              kind: "payment_fee",
              name: "Taxa sintética de pedido",
              paymentMethod: "pix",
              percentageBasisPoints: 500,
              fixedAmountInCents: 0,
              incidenceBase: "final_merchandise",
              applicationScope: "per_item",
              effectiveFrom: new Date(Date.now() - 86_400_000),
              effectiveUntil: null,
              source: "Regra sintética para pedido isolado",
              approve: true,
            },
            adminId,
          );
          const taxRule = await createFinancialChargeRule(
            database,
            {
              kind: "tax",
              name: "Tributo sintético zero",
              paymentMethod: null,
              percentageBasisPoints: 0,
              fixedAmountInCents: 0,
              incidenceBase: "commercial_base",
              applicationScope: "per_item",
              effectiveFrom: new Date(Date.now() - 86_400_000),
              effectiveUntil: null,
              source: "Regra sintética para pedido isolado",
              approve: true,
            },
            adminId,
          );
          const financial = await saveProductFinancialPricing(
            database,
            {
              productId: product.id,
              variationId: null,
              artistCostInCents: 10_000,
              policyId: policy.id,
              paymentMethod: "pix",
              paymentFeeRuleId: paymentRule.id,
              taxRuleId: taxRule.id,
              isDefault: true,
            },
            adminId,
          );
          assert.ok(financial.scenario);
          const legacy = calculateGrossedUpPrice({
            artistCostInCents: 10_000, rules: [paymentRule, taxRule], context: "per_item",
          });
          const legacyId = randomUUID();
          await sql`
            INSERT INTO product_pricing_scenarios (
              id, cost_id, payment_method, payment_fee_rule_id, tax_rule_id,
              expected_payment_fee_in_cents, expected_tax_in_cents, calculation_residual_in_cents,
              final_merchandise_price_in_cents, status, is_default, calculation_version,
              validated_by_user_id, validated_at
            ) VALUES (
              ${legacyId}, ${financial.cost.id}, 'pix', ${paymentRule.id}, ${taxRule.id},
              ${legacy.paymentFeeInCents}, ${legacy.taxInCents}, ${legacy.calculationResidualInCents},
              ${legacy.finalMerchandisePriceInCents}, 'validated', true, 'collab-pricing-v1',
              ${adminId}, now()
            )
          `;
          const oldScenarioId = randomUUID();
          await sql`
            INSERT INTO product_pricing_scenarios (id, cost_id, payment_method, calculation_residual_in_cents,
              final_merchandise_price_in_cents, status, is_default, calculation_version, validated_by_user_id, validated_at)
            VALUES (${oldScenarioId}, ${financial.cost.id}, 'pix', 0, 14000, 'validated', true, 'collab-pricing-v2', ${adminId}, now())
          `;
          await sql`UPDATE products SET price_in_cents = 14000 WHERE id = ${product.id}`;
          await setProductPublicationStatus(database, product.id, "published");
          const unpricedListing = await getPersistedProductListingBySlug(database, product.slug);
          assert.equal(unpricedListing?.id, product.id);
          assert.equal(unpricedListing.priceInCents, null);
          const request = {
            addressId,
            idempotencyKey: randomUUID(),
            items: [{ productId: product.id, variationId: variation.id, quantity: 1 }],
          };
          await assert.rejects(createOrderReservation(database, customerId, request), { code: "INVALID_PRICE" });
          await validateProductPricingScenario(database, financial.scenario.id, adminId);
          const [legacyPricing] = await sql<{ calculation_version: string; final_merchandise_price_in_cents: number }[]>`
            SELECT calculation_version, final_merchandise_price_in_cents
            FROM product_pricing_scenarios WHERE id = ${legacyId}
          `;
          assert.deepEqual(legacyPricing, {
            calculation_version: "collab-pricing-v1",
            final_merchandise_price_in_cents: legacy.finalMerchandisePriceInCents,
          });
          const published = await getProductDetail(database, product.id);
          const unitPrice = published?.product.priceInCents ?? 0;
          assert.equal(unitPrice, 16_000);
          const [oldScenario] = await sql`SELECT final_merchandise_price_in_cents FROM product_pricing_scenarios WHERE id = ${oldScenarioId}`;
          assert.equal(oldScenario?.final_merchandise_price_in_cents, 14_000);
          if (financeOnly) {
            const { verifyPaymentJourney } = await import("./commerce-journey");
            const quotedAt = new Date();
            const { orderId } = await createOrderReservation(database, customerId, request, {
              trustedShipping: { amountInCents: 1475, serviceId: "fixture:fin", quotedAt, expiresAt: new Date(quotedAt.getTime() + 60 * 60_000) },
            });
            await verifyPaymentJourney(database, {
              orderId, buyerId: customerId, otherId: otherCustomerId, adminId,
              unitPrice, shipping: 1475,
            });
            return;
          }
          await sql`UPDATE products SET publication_status = 'archived' WHERE id = ${product.id}`;
          await assert.rejects(
            createOrderReservation(database, customerId, request),
            (error) =>
              error instanceof OrderOperationError &&
              error.code === "PRODUCT_UNAVAILABLE",
          );
          await sql`
            UPDATE products
            SET publication_status = 'published', published_at = now()
            WHERE id = ${product.id}
          `;
          await assert.rejects(
            createOrderReservation(database, customerId, {
              ...request,
              idempotencyKey: randomUUID(),
              items: [{
                productId: product.id,
                variationId: "ffffffff-ffff-4fff-afff-ffffffffffff",
                quantity: 1,
              }],
            }),
            (error) =>
              error instanceof OrderOperationError &&
              error.code === "INVALID_VARIATION",
          );
          await assert.rejects(
            createOrderReservation(database, customerId, {
              ...request,
              idempotencyKey: randomUUID(),
              items: [{ productId: product.id, variationId: variation.id, quantity: 4 }],
            }),
            (error) =>
              error instanceof OrderOperationError &&
              error.code === "STOCK_UNAVAILABLE",
          );

          const stockBeforeRollback = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          await assert.rejects(
            createOrderReservation(database, customerId, {
              addressId,
              idempotencyKey: randomUUID(),
              items: [
                { productId: product.id, variationId: variation.id, quantity: 1 },
                {
                  productId: product.id,
                  variationId: "ffffffff-ffff-4fff-afff-ffffffffffff",
                  quantity: 1,
                },
              ],
            }),
          );
          const stockAfterRollback = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          assert.equal(
            stockAfterRollback[0]?.available_quantity,
            stockBeforeRollback[0]?.available_quantity,
          );

          const created = await createOrderReservation(
            database,
            customerId,
            request,
          );
          assert.equal(created.idempotent, false);
          const replayed = await createOrderReservation(
            database,
            customerId,
            request,
          );
          assert.deepEqual(replayed, { orderId: created.orderId, idempotent: true });
          const stockAfterReplay = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          assert.equal(stockAfterReplay[0]?.available_quantity, 2);
          const detail = await getCustomerOrder(database, customerId, created.orderId);
          assert.equal(detail?.items[0]?.unitPriceInCents, unitPrice);
          assert.equal(detail?.items[0]?.subtotalInCents, unitPrice);
          assert.equal(detail?.street, "Rua Original");
          assert.equal(
            await getCustomerOrder(database, otherCustomerId, created.orderId),
            null,
          );
          await sql`
            UPDATE customer_addresses SET street = 'Rua Alterada' WHERE id = ${addressId}
          `;
          assert.equal(
            (await getCustomerOrder(database, customerId, created.orderId))?.street,
            "Rua Original",
          );
          await assert.rejects(
            cancelCustomerOrder(database, otherCustomerId, created.orderId),
            (error) =>
              error instanceof OrderOperationError && error.code === "NOT_FOUND",
          );
          await assert.rejects(
            confirmOrderPayment(database, created.orderId, {
              provider: "mercado_pago",
              providerPaymentId: "synthetic-unverified",
              providerVerified: false,
              amountInCents: unitPrice,
              idempotencyKey: randomUUID(),
              verifiedAt: new Date(),
            }),
            (error) =>
              error instanceof OrderOperationError &&
              error.code === "PAYMENT_UNVERIFIED",
          );
          await expectPostgresCode(
            sql`
              UPDATE orders
              SET status = 'shipped'
              WHERE id = ${created.orderId}
            `,
            "23514",
          );
          await expectPostgresCode(
            sql`
              UPDATE orders
              SET status = 'paid', shipping_amount_in_cents = 0,
                  total_amount_in_cents = merchandise_subtotal_in_cents,
                  payment_provider = 'visual-return',
                  payment_reference = 'untrusted', paid_at = now()
              WHERE id = ${created.orderId}
            `,
            "23514",
          );

          const wrongPriceOrderId = randomUUID();
          await sql`
            INSERT INTO orders (
              id, customer_user_id, address_id, status, recipient_name,
              postal_code, street, number, neighborhood, city, state_code,
              merchandise_subtotal_in_cents
            ) VALUES (
              ${wrongPriceOrderId}, ${customerId}, ${addressId}, 'initiated',
              'Cliente Pedido', '28616000', 'Rua Original', '10', 'Centro',
              'Lumiar', 'RJ', 1
            )
          `;
          await expectPostgresCode(
            sql`
              INSERT INTO order_items (
                order_id, product_id, variation_id, artist_id,
                pricing_scenario_id, product_name, artist_name, sku,
                variation_snapshot, financial_policy_code,
                financial_policy_version, financial_calculation_version,
                quantity, unit_price_in_cents, subtotal_in_cents
              ) VALUES (
                ${wrongPriceOrderId}, ${product.id}, ${variation.id}, ${artist.id},
                ${financial.scenario.id}, ${product.name}, ${artist.artisticName},
                ${variation.sku},
                ${JSON.stringify({ color: "Vinho", size: "Único", characteristics: {} })}::jsonb,
                ${policy.code}, ${policy.version},
                ${financial.scenario.calculationVersion}, 1, 1, 1
              )
            `,
            "23514",
          );

          await cancelCustomerOrder(database, customerId, created.orderId);
          await cancelCustomerOrder(database, customerId, created.orderId);
          const cancellationNotifications = await sql<{ kind: string }[]>`
            SELECT kind FROM transactional_email_outbox
            WHERE order_id = ${created.orderId} ORDER BY kind
          `;
          assert.deepEqual(cancellationNotifications.map(({ kind }) => kind), [
            "order_awaiting_payment",
            "order_cancelled",
          ]);
          const stockAfterCancel = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          assert.equal(stockAfterCancel[0]?.available_quantity, 3);
          const cancelledDetail = await getCustomerOrder(
            database,
            customerId,
            created.orderId,
          );
          assert.deepEqual(
            cancelledDetail?.history.map((event) => event.nextStatus),
            ["awaiting_payment", "cancelled"],
          );

          const expirationNow = new Date();
          const expiring = await createOrderReservation(
            database,
            customerId,
            { ...request, idempotencyKey: randomUUID() },
            { now: expirationNow, reservationMinutes: 1 },
          );
          const afterExpiry = new Date(expirationNow.getTime() + 120_000);
          await expireOrderReservation(database, expiring.orderId, afterExpiry);
          await expireOrderReservation(database, expiring.orderId, afterExpiry);
          const stockAfterExpiry = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          assert.equal(stockAfterExpiry[0]?.available_quantity, 3);

          await sql`
            UPDATE product_variations SET available_quantity = 1 WHERE id = ${variation.id}
          `;
          const { mockShippingQuote, verifyPaymentJourney } = await import("./commerce-journey");
          const trustedShipping = await mockShippingQuote();
          const concurrent = await Promise.allSettled([
            createOrderReservation(
              database,
              customerId,
              { ...request, idempotencyKey: randomUUID() },
              { trustedShipping },
            ),
            createOrderReservation(
              database,
              otherCustomerId,
              { addressId: otherAddressId, idempotencyKey: randomUUID(), items: request.items },
              { trustedShipping },
            ),
          ]);
          assert.deepEqual(
            concurrent.map((result) => result.status).sort(),
            ["fulfilled", "rejected"],
          );
          assert.ok(
            concurrent.some(
              (result) =>
                result.status === "rejected" &&
                result.reason instanceof OrderOperationError &&
                new Set(["STOCK_UNAVAILABLE", "CONFLICT"]).has(
                  result.reason.code,
                ),
            ),
          );
          const finalStock = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          assert.equal(finalStock[0]?.available_quantity, 0);
          const reserved = concurrent.find((result) => result.status === "fulfilled");
          assert.ok(reserved);
          const paidOrderId = reserved.value.orderId;
          const buyer = concurrent[0].status === "fulfilled" ? customer : other;
          const nonBuyer = buyer.id === customer.id ? other : customer;
          await verifyPaymentJourney(database, { orderId: paidOrderId, adminId, buyerId: buyer.id, otherId: nonBuyer.id, unitPrice, shipping: trustedShipping.amountInCents });
          const fulfillmentNotifications = await sql<{ kind: string }[]>`
            SELECT kind FROM transactional_email_outbox
            WHERE order_id = ${paidOrderId} ORDER BY kind
          `;
          assert.deepEqual(fulfillmentNotifications.map(({ kind }) => kind), [
            "order_awaiting_payment",
            "payment_confirmed",
            "payment_not_completed",
            "order_preparing",
            "order_shipped",
            "order_delivered",
            "refund_confirmed",
          ]);
          assert.ok(await whatsAppNotificationsSchemaAvailable(database));
          const whatsapp = resolveAdministrativeWhatsAppConfiguration({
            enabled: "true", accessToken: "fixture-meta-token", phoneNumberId: "1234567890",
            apiVersion: "v25.0", templateName: "pagamento_confirmado_teste",
            recipientOne: "12025550101", recipientTwo: "12025550102", baseURL: "https://collab.example.invalid",
          });
          assert.ok(whatsapp);
          const recovers = await Promise.all([0, 1].map(() => reconcileMissingWhatsAppNotifications(database)));
          assert.deepEqual(recovers.sort(), [0, 2]);
          const acceptedPhones: string[] = [];
          const attempts: string[] = [];
          const paymentJobs = (recipient: 0 | 1, now?: Date) => processTransactionalEmailQueue({
            queue: createTransactionalEmailQueue(database, whatsapp.trustedOrigin, [WHATSAPP_PAYMENT_NOTIFICATION_KINDS[recipient]]),
            now,
            sendJob: createWhatsAppPaymentSender(whatsapp, recipient, async (_, request) => {
              const { to } = JSON.parse(String(request?.body));
              assert.equal(to, whatsapp.recipients[recipient]);
              const previousAttempts = attempts.filter((entry) => entry === to).length;
              attempts.push(to);
              if (recipient === 0 && previousAttempts === 0) {
                return Response.json({ error: { code: 130429 } }, { status: 429 });
              }
              acceptedPhones.push(to);
              return Response.json({ messages: [{ id: `wamid.synthetic_${recipient}` }] });
            }),
          });
          const emailStatesBefore = await listOrderNotificationStates(database, paidOrderId);
          assert.deepEqual(emailStatesBefore.map(({ kind }) => kind).sort(), fulfillmentNotifications.map(({ kind }) => kind).sort());
          const whatsappReports = await Promise.all([paymentJobs(0), paymentJobs(0), paymentJobs(1)]);
          assert.equal(whatsappReports.reduce((sum, report) => sum + report.processed, 0), 2);
          assert.deepEqual(acceptedPhones, [whatsapp.recipients[1]]);
          assert.equal(await reconcileMissingWhatsAppNotifications(database), 0);
          const afterRetryDelay = new Date(Date.now() + 6 * 60_000);
          assert.equal((await paymentJobs(0, afterRetryDelay)).accepted, 1);
          assert.equal((await paymentJobs(1, afterRetryDelay)).processed, 0);
          assert.equal((await paymentJobs(0, afterRetryDelay)).processed, 0);
          assert.deepEqual(acceptedPhones, [whatsapp.recipients[1], whatsapp.recipients[0]]);
          assert.deepEqual(await listOrderNotificationStates(database, paidOrderId), emailStatesBefore);
          const [stockAfterRefund] = await sql<{ available_quantity: number }[]>`
            SELECT available_quantity FROM product_variations WHERE id = ${variation.id}
          `;
          assert.equal(stockAfterRefund?.available_quantity, 0);
          assert.equal(transport.messages.length, 0);
          if (process.env.COLLAB_E2E_BROWSER) {
            const { runBrowserJourney } = await import("./browser-journey.mjs");
            await runBrowserJourney({
              databaseUrl, sessionSecret, orderId: paidOrderId, productId: product.id,
              adminCookie: admin.cookie, buyerCookie: buyer.cookie, otherCookie: nonBuyer.cookie,
            });
          }
          await sql`UPDATE product_variations SET available_quantity = 1 WHERE id = ${variation.id}`;
          const { target, connectionId } = await mapStockFixture(sql, product.id, variation.id);
          if (journeyOnly) {
            const checkoutSku = await createVariation(database, {
              productId: product.id, sku: "RAILWAY-CHECKOUT", color: null, size: null,
              availableQuantity: 1, specificPriceInCents: null, isActive: true, isDefault: false,
            });
            const incompatibleSku = await createVariation(database, {
              productId: product.id, sku: "RAILWAY-LEGACY", color: null, size: null,
              availableQuantity: 4, specificPriceInCents: null, isActive: true, isDefault: false,
            });
            await setProductPublicationStatus(database, product.id, "draft");
            const legacySkuPricing = await saveProductFinancialPricing(database, {
              productId: null, variationId: incompatibleSku.id, artistCostInCents: 10_000,
              policyId: policy.id, paymentMethod: "pix", paymentFeeRuleId: paymentRule.id,
              taxRuleId: taxRule.id, isDefault: true,
            }, adminId);
            await sql`
              INSERT INTO product_pricing_scenarios (id, cost_id, payment_method, calculation_residual_in_cents,
                final_merchandise_price_in_cents, status, is_default, calculation_version, validated_by_user_id, validated_at)
              VALUES (${randomUUID()}, ${legacySkuPricing.cost.id}, 'pix', 0, 14000, 'validated', true, 'collab-pricing-v2', ${adminId}, now())
            `;
            await sql`UPDATE product_variations SET specific_price_in_cents = 14000 WHERE id = ${incompatibleSku.id}`;
            await setProductPublicationStatus(database, product.id, "published");
            await upsertShippingProfile(database, {
              productId: product.id, variationId: null, itemWeightGrams: 500,
              itemHeightCm: 12, itemWidthCm: 12, itemLengthCm: 12, packageWeightGrams: 650,
              packageHeightCm: 16, packageWidthCm: 16, packageLengthCm: 16,
              isFragile: false, shipsSeparately: false, unitsPerPackage: 1,
            });
            await sql`COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_RAILWAY_HOMOLOGACAO_FIXTURE'`;
            try {
              const runtime = spawnSync(process.execPath, [
                "--conditions=react-server", "--experimental-test-module-mocks", "--import", "tsx",
                "--test", "--test-reporter=tap", "tests/integration/railway-catalog-runtime.test.ts",
              ], {
                env: { ...process.env, NODE_TEST_CONTEXT: undefined, COLLAB_RAILWAY_TEST_FIXTURE: JSON.stringify({
                  slug: product.slug, productId: product.id, variationId: variation.id, connectionId,
                  checkoutSkuId: checkoutSku.id, incompatibleSkuId: incompatibleSku.id, customerId, addressId,
                }) },
                encoding: "utf8",
                stdio: ["ignore", "pipe", "inherit"],
              });
              assert.ifError(runtime.error);
              process.stdout.write(runtime.stdout);
              assert.equal(runtime.status, 0, "O cenário de runtime Railway precisa passar.");
              assert.match(runtime.stdout, /^# pass 1$/mu);
            } finally {
              await sql`COMMENT ON DATABASE collab_test_catalog IS 'COLLAB_ISOLATED_TEST_DATABASE'`;
            }
          }
          const [site, shop] = await Promise.allSettled([
            createOrderReservation(
              database, customerId, { ...request, idempotencyKey: randomUUID() },
              { trustedShipping: await mockShippingQuote() },
            ),
            applyStockChannelCommand(database, adminId, {
              id: randomUUID(), variationId: variation.id, kind: "allocate",
              warehouseId: "201", exclusive: true, quantity: 1,
            }, target),
          ]);
          assert.equal(Number(site.status === "fulfilled") + Number(shop.status === "fulfilled"), 1);
          if (site.status === "rejected") assert.ok(site.reason instanceof OrderOperationError);
          if (shop.status === "rejected") assert.ok(shop.reason instanceof StockChannelError);
          const [channelBalance] = await sql`
            SELECT site_available, site_reserved::int, tiktok_held, physical_quantity::int
            FROM stock_balances WHERE variation_id = ${variation.id}
          `;
          assert.deepEqual(channelBalance, {
            site_available: 0, physical_quantity: 1,
            site_reserved: Number(site.status === "fulfilled"),
            tiktok_held: Number(shop.status === "fulfilled"),
          });
        },
      );

      await t.test("aplica rate limit ao login", async () => {
        await resetIsolatedDatabase(sql);
        await runMigrations(runnerOptions());

        const auth = createCollabAuth({
          database: drizzle({ client: sql, schema }),
          baseURL: authBaseURL,
          secret: "collab-rate-limit-test-secret-with-32-chars",
          emailTransport: new MemoryAuthEmailTransport(),
          publicSignupEnabled: true,
        });
        const statuses: number[] = [];
        for (let attempt = 0; attempt < 9; attempt += 1) {
          const response = await authRequest(auth, "/sign-in/email", {
            body: {
              email: "rate-limit@example.com",
              password: "tentativa-invalida-2026",
            },
            ipAddress: "192.0.2.9",
          });
          statuses.push(response.status);
        }

        assert.equal(statuses.at(-1), 429);
        assert.equal(statuses.slice(0, 8).includes(429), false);
      });

      await t.test("rejeita migration alterada depois da aplicação", async () => {
        await resetIsolatedDatabase(sql);
        const id = "9000_checksum_probe";
        const directory = await createMigrationFixture(
          id,
          "CREATE TABLE checksum_probe (id integer PRIMARY KEY);",
        );

        try {
          await runMigrations(runnerOptions(directory));
          await writeMigrationFixture(
            directory,
            id,
            "CREATE TABLE checksum_probe (id bigint PRIMARY KEY);",
          );
          await expectRunnerCode(
            runMigrations(runnerOptions(directory)),
            "CHECKSUM_MISMATCH",
          );
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      });

      await t.test("rejeita manifesto inválido antes de conectar", async () => {
        const id = "9001_invalid_manifest";
        const directory = await createMigrationFixture(id, "SELECT 1;");

        try {
          const manifestPath = path.join(directory, "manifest.json");
          await writeFile(
            manifestPath,
            `${JSON.stringify(
              {
                formatVersion: 1,
                migrations: [
                  { id, file: `${id}.sql`, sha256: "0".repeat(64) },
                ],
              },
              null,
              2,
            )}\n`,
            "utf8",
          );
          await expectRunnerCode(
            runMigrations(runnerOptions(directory)),
            "MANIFEST_INVALID",
          );
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      });

      await t.test("reverte DDL e ledger quando uma migration falha", async () => {
        await resetIsolatedDatabase(sql);
        const directory = await createMigrationFixture(
          "9002_rollback_probe",
          "CREATE TABLE rollback_probe (id integer); SELECT 1 / 0;",
        );

        try {
          await expectRunnerCode(
            runMigrations(runnerOptions(directory)),
            "MIGRATION_FAILED",
          );
          const objects = await sql<
            { probe: string | null; ledger: string | null }[]
          >`
            SELECT
              to_regclass('public.rollback_probe')::text AS probe,
              to_regclass('public.collab_schema_migrations')::text AS ledger
          `;
          assert.deepEqual(objects[0], { probe: null, ledger: null });
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      });

      await t.test("serializa dois runners concorrentes sem duplicar", async () => {
        await resetIsolatedDatabase(sql);
        const directory = await createMigrationFixture(
          "9003_concurrent_runner",
          "CREATE TABLE concurrent_runner_probe (id integer); SELECT pg_sleep(0.4);",
        );

        try {
          const reports = await Promise.all([
            runMigrations(runnerOptions(directory)),
            runMigrations(runnerOptions(directory)),
          ]);
          assert.deepEqual(
            reports.map((report) => report.applied.length).sort(),
            [0, 1],
          );
          assert.deepEqual(
            reports.map((report) => report.skipped.length).sort(),
            [0, 1],
          );
          const ledger = await sql<{ total: number }[]>`
            SELECT count(*)::integer AS total
            FROM collab_schema_migrations
          `;
          assert.equal(ledger[0]?.total, 1);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      });

      await t.test("não registra migration após interrupção da conexão", async () => {
        await resetIsolatedDatabase(sql);
        const directory = await createMigrationFixture(
          "9004_connection_interruption",
          "CREATE TABLE interrupted_runner_probe (id integer);",
        );

        try {
          await expectRunnerCode(
            runMigrations({
              ...runnerOptions(directory),
              onLockAcquired: async ({ backendPid }) => {
                const result = await sql<{ terminated: boolean }[]>`
                  SELECT pg_terminate_backend(${backendPid}) AS terminated
                `;
                assert.equal(result[0]?.terminated, true);
              },
            }),
            "RUNNER_FAILED",
          );
          const objects = await sql<
            { probe: string | null; ledger: string | null }[]
          >`
            SELECT
              to_regclass('public.interrupted_runner_probe')::text AS probe,
              to_regclass('public.collab_schema_migrations')::text AS ledger
          `;
          assert.deepEqual(objects[0], { probe: null, ledger: null });
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      });
    } finally {
      await sql.end({ timeout: 5 });
    }
  },
);
