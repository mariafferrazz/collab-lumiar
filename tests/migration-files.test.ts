import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const projectRoot = process.cwd();
const migrationsDirectory = path.join(projectRoot, "drizzle");
const catalogMigrationFile = "0000_collab_catalog.sql";
const authMigrationFile = "0001_collab_auth.sql";
const financialMigrationFile = "0002_collab_financial_pricing.sql";
const mediaMigrationFile = "0003_collab_media_storage.sql";
const ordersMigrationFile = "0004_collab_orders.sql";
const paymentsMigrationFile = "0005_collab_mercado_pago.sql";
const operationalFinancialMigrationFile =
  "0006_collab_financial_operations.sql";
const fiscalMigrationFile = "0007_collab_fiscal.sql";
const notificationsMigrationFile =
  "0008_collab_transactional_notifications.sql";

const whatsAppMigrationFile = "0009_collab_whatsapp_notification_targets.sql";

const netMarginMigrationFile = "0010_collab_net_margin.sql";
const salesChannelsMigrationFile = "0011_collab_sales_channels.sql";
const tiktokShopAuthorizationMigrationFile =
  "0012_collab_tiktok_shop_authorization.sql";
const tiktokShopWebhooksMigrationFile = "0013_collab_tiktok_shop_webhooks.sql";
const tiktokShopCatalogMigrationFile = "0014_collab_tiktok_shop_catalog.sql";
const multichannelStockMigrationFile = "0015_collab_multichannel_stock.sql";
const tiktokOrdersMigrationFile = "0016_collab_tiktok_shop_orders.sql";
const tiktokAfterSalesMigrationFile = "0017_collab_tiktok_shop_after_sales.sql";
const tiktokDispatchesMigrationFile = "0018_collab_tiktok_shop_dispatches.sql";
const tiktokFinanceMigrationFile = "0019_collab_tiktok_shop_finance.sql";
const tiktokReconciliationMigrationFile =
  "0020_collab_tiktok_shop_reconciliation.sql";
const tiktokNotificationsMigrationFile =
  "0021_collab_tiktok_shop_notifications.sql";
const sitePricingMigrationFile = "0022_collab_site_pricing_v3.sql";

interface MigrationManifest {
  formatVersion: number;
  migrations: Array<{
    id: string;
    file: string;
    sha256: string;
  }>;
}

async function readMigration(file = catalogMigrationFile) {
  return readFile(path.join(migrationsDirectory, file), "utf8");
}

test("mantém checksums e ordem das migrations no manifesto", async () => {
  const [
    catalogSql,
    authSql,
    financialSql,
    mediaSql,
    ordersSql,
    paymentsSql,
    operationalFinancialSql,
    fiscalSql,
    notificationsSql,
    whatsAppSql,
    netMarginSql,
    salesChannelsSql,
    tiktokShopAuthorizationSql,
    tiktokShopWebhooksSql,
    tiktokShopCatalogSql,
    multichannelStockSql,
    tiktokOrdersSql,
    tiktokAfterSalesSql,
    tiktokNotificationsSql,
    sitePricingSql,
    manifestContents,
  ] = await Promise.all([
    readFile(path.join(migrationsDirectory, catalogMigrationFile)),
    readFile(path.join(migrationsDirectory, authMigrationFile)),
    readFile(path.join(migrationsDirectory, financialMigrationFile)),
    readFile(path.join(migrationsDirectory, mediaMigrationFile)),
    readFile(path.join(migrationsDirectory, ordersMigrationFile)),
    readFile(path.join(migrationsDirectory, paymentsMigrationFile)),
    readFile(path.join(migrationsDirectory, operationalFinancialMigrationFile)),
    readFile(path.join(migrationsDirectory, fiscalMigrationFile)),
    readFile(path.join(migrationsDirectory, notificationsMigrationFile)),
    readMigration(whatsAppMigrationFile),
    readMigration(netMarginMigrationFile),
    readFile(path.join(migrationsDirectory, salesChannelsMigrationFile)),
    readFile(
      path.join(migrationsDirectory, tiktokShopAuthorizationMigrationFile),
    ),
    readFile(path.join(migrationsDirectory, tiktokShopWebhooksMigrationFile)),
    readFile(path.join(migrationsDirectory, tiktokShopCatalogMigrationFile)),
    readFile(path.join(migrationsDirectory, multichannelStockMigrationFile)),
    readFile(path.join(migrationsDirectory, tiktokOrdersMigrationFile)),
    readFile(path.join(migrationsDirectory, tiktokAfterSalesMigrationFile)),
    readFile(path.join(migrationsDirectory, tiktokNotificationsMigrationFile)),
    readFile(path.join(migrationsDirectory, sitePricingMigrationFile)),
    readFile(path.join(migrationsDirectory, "manifest.json"), "utf8"),
  ]);
  const manifest = JSON.parse(manifestContents) as MigrationManifest;

  assert.equal(manifest.formatVersion, 1);
  assert.deepEqual(
    manifest.migrations.map(({ id, file }) => ({ id, file })),
    [
      { id: "0000_collab_catalog", file: catalogMigrationFile },
      { id: "0001_collab_auth", file: authMigrationFile },
      { id: "0002_collab_financial_pricing", file: financialMigrationFile },
      { id: "0003_collab_media_storage", file: mediaMigrationFile },
      { id: "0004_collab_orders", file: ordersMigrationFile },
      { id: "0005_collab_mercado_pago", file: paymentsMigrationFile },
      {
        id: "0006_collab_financial_operations",
        file: operationalFinancialMigrationFile,
      },
      { id: "0007_collab_fiscal", file: fiscalMigrationFile },
      {
        id: "0008_collab_transactional_notifications",
        file: notificationsMigrationFile,
      },
      {
        id: "0009_collab_whatsapp_notification_targets",
        file: whatsAppMigrationFile,
      },
      { id: "0010_collab_net_margin", file: netMarginMigrationFile },
      { id: "0011_collab_sales_channels", file: salesChannelsMigrationFile },
      {
        id: "0012_collab_tiktok_shop_authorization",
        file: tiktokShopAuthorizationMigrationFile,
      },
      {
        id: "0013_collab_tiktok_shop_webhooks",
        file: tiktokShopWebhooksMigrationFile,
      },
      {
        id: "0014_collab_tiktok_shop_catalog",
        file: tiktokShopCatalogMigrationFile,
      },
      {
        id: "0015_collab_multichannel_stock",
        file: multichannelStockMigrationFile,
      },
      { id: "0016_collab_tiktok_shop_orders", file: tiktokOrdersMigrationFile },
      {
        id: "0017_collab_tiktok_shop_after_sales",
        file: tiktokAfterSalesMigrationFile,
      },
      {
        id: "0018_collab_tiktok_shop_dispatches",
        file: tiktokDispatchesMigrationFile,
      },
      {
        id: "0019_collab_tiktok_shop_finance",
        file: tiktokFinanceMigrationFile,
      },
      {
        id: "0020_collab_tiktok_shop_reconciliation",
        file: tiktokReconciliationMigrationFile,
      },
      {
        id: "0021_collab_tiktok_shop_notifications",
        file: tiktokNotificationsMigrationFile,
      },
      { id: "0022_collab_site_pricing_v3", file: sitePricingMigrationFile },
      {
        id: "0023_collab_storefront_publication",
        file: "0023_collab_storefront_publication.sql",
      },
      { id: "0024_collab_artist_logo", file: "0024_collab_artist_logo.sql" },
    ],
  );
  assert.equal(
    manifest.migrations[0]?.sha256,
    createHash("sha256").update(catalogSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[0]?.sha256,
    "1ce1576bf47f998a8444487d9e4ea1541f1b8f247636b3f5676b901373b09527",
  );
  assert.equal(
    manifest.migrations[1]?.sha256,
    createHash("sha256").update(authSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[2]?.sha256,
    createHash("sha256").update(financialSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[3]?.sha256,
    createHash("sha256").update(mediaSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[4]?.sha256,
    createHash("sha256").update(ordersSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[5]?.sha256,
    createHash("sha256").update(paymentsSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[6]?.sha256,
    createHash("sha256").update(operationalFinancialSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[7]?.sha256,
    createHash("sha256").update(fiscalSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[8]?.sha256,
    createHash("sha256").update(notificationsSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[9]?.sha256,
    createHash("sha256").update(whatsAppSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[10]?.sha256,
    createHash("sha256").update(netMarginSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[11]?.sha256,
    createHash("sha256").update(salesChannelsSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[12]?.sha256,
    createHash("sha256").update(tiktokShopAuthorizationSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[13]?.sha256,
    createHash("sha256").update(tiktokShopWebhooksSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[14]?.sha256,
    createHash("sha256").update(tiktokShopCatalogSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[15]?.sha256,
    createHash("sha256").update(multichannelStockSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[16]?.sha256,
    createHash("sha256").update(tiktokOrdersSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[17]?.sha256,
    createHash("sha256").update(tiktokAfterSalesSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[21]?.sha256,
    createHash("sha256").update(tiktokNotificationsSql).digest("hex"),
  );
  assert.equal(
    manifest.migrations[22]?.sha256,
    createHash("sha256").update(sitePricingSql).digest("hex"),
  );
});

test("migration cria somente as oito tabelas de domínio", async () => {
  const sql = await readMigration();
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gm)].map(
    (match) => match[1],
  );

  assert.deepEqual(tableNames, [
    "artists",
    "categories",
    "products",
    "product_categories",
    "product_variations",
    "product_images",
    "shipping_profiles",
    "customer_addresses",
  ]);
  assert.doesNotMatch(
    sql,
    /^CREATE TABLE "(?:user|session|account|verification)"/gm,
  );
});

test("migration inclui proteções de hierarquia, publicação e auditoria", async () => {
  const sql = await readMigration();

  assert.match(sql, /CREATE FUNCTION "collab_prevent_category_cycle"/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /CREATE FUNCTION "collab_assert_product_publishable"/);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/g);
  assert.match(sql, /CREATE FUNCTION "collab_set_updated_at"/);
  assert.equal([...sql.matchAll(/BEFORE UPDATE ON "/g)].length, 7);
  assert.match(sql, /product_variations_default_product_unique/);
  assert.match(sql, /product_images_primary_product_unique/);
});

test("migration inicial não contém DML, alteração destrutiva ou credencial", async () => {
  const sql = await readMigration();

  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER)\b/gim,
  );
  assert.doesNotMatch(sql, /postgres(?:ql)?:\/\//i);
  assert.doesNotMatch(sql, /DATABASE_URL|PASSWORD|ACCESS_TOKEN/i);
});

test("migration de autenticação segue o schema oficial UUID", async () => {
  const sql = await readMigration(authMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );

  assert.deepEqual(tableNames, ["user", "session", "account", "verification"]);
  assert.match(sql, /"id" uuid PRIMARY KEY/gmu);
  assert.match(sql, /"user_id" uuid NOT NULL/gmu);
  assert.match(sql, /"role" text DEFAULT 'CUSTOMER' NOT NULL/u);
  assert.match(sql, /CHECK \("role" IN \('CUSTOMER', 'ADMIN'\)\)/u);
  assert.match(sql, /customer_addresses_user_id_user_id_fk/u);
  assert.match(sql, /ON DELETE CASCADE/u);
  assert.doesNotMatch(sql, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/gimu);
  assert.doesNotMatch(sql, /postgres(?:ql)?:\/\//iu);
  assert.doesNotMatch(sql, /DATABASE_URL|BETTER_AUTH_SECRET/iu);
});

test("migration financeira preserva o acordo e exige histórico auditável", async () => {
  const sql = await readMigration(financialMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "financial_pricing_policies",
    "financial_charge_rules",
    "product_financial_costs",
    "product_pricing_scenarios",
    "financial_audit_events",
  ]);
  assert.match(sql, /commercial_markup_basis_points" = 4000/u);
  assert.match(sql, /owner_share_basis_points" = 5000/u);
  assert.match(sql, /organizer_share_basis_points" = 5000/u);
  assert.match(sql, /product_financial_costs_fixed_agreement/u);
  assert.match(sql, /payment_method" IS DISTINCT FROM NEW\."payment_method/u);
  assert.match(sql, /c\."id" IS NULL OR s\."id" IS NULL/u);
  assert.match(sql, /collab_protect_financial_history/u);
  assert.match(sql, /collab_assert_product_financially_publishable/u);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/gu);
  assert.doesNotMatch(sql, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/gimu);
  assert.doesNotMatch(sql, /postgres(?:ql)?:\/\//iu);
  assert.doesNotMatch(sql, /ACCESS_TOKEN|DATABASE_URL|PASSWORD/iu);
});

test("migration de mídia é aditiva, privada e protege publicação", async () => {
  const sql = await readMigration(mediaMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "media_assets",
    "media_variants",
    "product_media_links",
    "artist_images",
  ]);
  assert.match(sql, /CREATE TYPE "media_asset_status"/u);
  assert.match(sql, /media_assets_exactly_one_owner/u);
  assert.match(sql, /media_assets_actor_idempotency_unique/u);
  assert.match(sql, /collab_assert_product_media_publishable/u);
  assert.match(sql, /published product requires a ready primary media asset/u);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/gu);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER)\b/gimu,
  );
  assert.doesNotMatch(
    sql,
    /ACCESS_TOKEN|DATABASE_URL|PASSWORD|SECRET_ACCESS/iu,
  );
});

test("migration de pedidos protege estoque, histórico e pagamento", async () => {
  const sql = await readMigration(ordersMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "orders",
    "order_items",
    "stock_reservations",
    "order_status_history",
    "order_idempotency_keys",
  ]);
  assert.match(sql, /invalid order status transition/u);
  assert.match(sql, /paid status requires verified server-side confirmation/u);
  assert.match(sql, /order item snapshots are append-only/u);
  assert.match(sql, /stock reservation must match its order item/u);
  assert.match(sql, /order_idempotency_keys_scope_unique/u);
  assert.doesNotMatch(
    sql,
    /^(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER)\b/gimu,
  );
  assert.doesNotMatch(
    sql,
    /ACCESS_TOKEN|DATABASE_URL|PASSWORD|WEBHOOK_SECRET/iu,
  );
});

test("migration do Mercado Pago é aditiva, idempotente e auditável", async () => {
  const sql = await readMigration(paymentsMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "payment_attempts",
    "payment_webhook_events",
    "payment_status_events",
  ]);
  assert.match(sql, /payment_attempts_idempotency_unique/u);
  assert.match(sql, /payment_attempts_provider_payment_unique/u);
  assert.match(sql, /payment_webhook_events_provider_event_unique/u);
  assert.match(sql, /payment status events are append-only/u);
  assert.match(sql, /payment webhook identity cannot change/u);
  assert.doesNotMatch(sql, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/gimu);
  assert.doesNotMatch(
    sql,
    /ACCESS_TOKEN|WEBHOOK_SECRET|DATABASE_URL|PASSWORD/iu,
  );
});

test("migration financeira operacional é aditiva e protege repasses", async () => {
  const sql = await readMigration(operationalFinancialMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "financial_order_snapshots",
    "financial_operational_events",
    "financial_payables",
    "financial_payouts",
  ]);
  assert.match(sql, /financial snapshots cannot be deleted/u);
  assert.match(sql, /financial events are append-only/u);
  assert.match(sql, /financial payout exceeds payable amount/u);
  assert.match(sql, /financial_payables_artist_unique/u);
  assert.match(sql, /collab_validate_financial_payout/u);
  assert.doesNotMatch(sql, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/gimu);
  assert.doesNotMatch(
    sql,
    /ACCESS_TOKEN|WEBHOOK_SECRET|DATABASE_URL|PASSWORD/iu,
  );
});

test("migration fiscal é aditiva, privada e não emite documentos", async () => {
  const sql = await readMigration(fiscalMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "fiscal_settings",
    "product_fiscal_profiles",
    "fiscal_documents",
    "fiscal_document_items",
    "fiscal_document_events",
  ]);
  assert.match(sql, /fiscal_settings_validated_complete/u);
  assert.match(sql, /product_fiscal_profiles_validated_complete/u);
  assert.match(sql, /fiscal_documents_authorization_complete/u);
  assert.match(sql, /fiscal document payment must belong to its order/u);
  assert.match(sql, /fiscal snapshots and events are append-only/u);
  assert.match(sql, /fiscal_documents_idempotency_unique/u);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER)\b/gimu,
  );
  assert.doesNotMatch(
    sql,
    /ACCESS_TOKEN|CERTIFICATE|PRIVATE_KEY|DATABASE_URL|PASSWORD/iu,
  );
  assert.doesNotMatch(sql, /SEFAZ|DANFE|<\?xml/iu);
});

test("migration de notificações cria outbox idempotente e auditável", async () => {
  const sql = await readMigration(notificationsMigrationFile);
  const tableNames = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(tableNames, [
    "transactional_email_outbox",
    "transactional_email_attempts",
  ]);
  assert.match(sql, /transactional_email_outbox_order_kind_unique/u);
  assert.match(sql, /CREATE VIEW public\."collab_transactional_email_events"/u);
  assert.match(sql, /AFTER INSERT ON "order_status_history"/u);
  assert.match(
    sql,
    /AFTER INSERT ON "payment_status_events"\s+DEFERRABLE INITIALLY DEFERRED/u,
  );
  assert.match(sql, /invalid transactional email status transition/u);
  assert.match(sql, /transactional email attempts are append-only/u);
  assert.match(sql, /accepted by a provider does not mean delivered/u);
  assert.doesNotMatch(sql, /RESEND_API_KEY|AUTH_EMAIL_FROM|PASSWORD/iu);
  const outsideFunctions = sql.replace(/\$\$[\s\S]*?\$\$/gu, "");
  assert.doesNotMatch(
    outsideFunctions,
    /^\s*(?:INSERT|TRUNCATE|DROP|ALTER)\b/gimu,
  );
});

test("preflight aceita somente marcador development com URL de loopback", () => {
  const scriptPath = path.join(
    projectRoot,
    "scripts",
    "db-migrations-check.mjs",
  );
  const safeEnvironment = {
    ...process.env,
    DATABASE_ENVIRONMENT: "development",
    DATABASE_URL: "postgresql://placeholder@127.0.0.1:5432/placeholder",
  };
  const safeResult = spawnSync(process.execPath, [scriptPath], {
    cwd: projectRoot,
    encoding: "utf8",
    env: safeEnvironment,
  });

  assert.equal(safeResult.status, 0, safeResult.stderr);
  assert.match(safeResult.stdout, /nenhuma conexão foi aberta/);

  const unsafeResult = spawnSync(process.execPath, [scriptPath], {
    cwd: projectRoot,
    encoding: "utf8",
    env: {
      ...safeEnvironment,
      DATABASE_URL: "postgresql://placeholder@db.example.invalid/placeholder",
    },
  });

  assert.notEqual(unsafeResult.status, 0);
  assert.match(unsafeResult.stderr, /túnel local de development/);
  assert.doesNotMatch(
    `${unsafeResult.stdout}${unsafeResult.stderr}`,
    /placeholder@|db\.example\.invalid/,
  );
});
