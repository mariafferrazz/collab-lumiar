import assert from "node:assert/strict";
import test from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import {
  CURRENT_PRICING_VERSION,
  NET_MARGIN_CALCULATION_VERSION,
} from "@/lib/financial/calculation";
import {
  reconcileFinancialSnapshot,
  recordFinancialPayout,
} from "@/lib/financial/operations";
import { validateProductPricingScenario } from "@/lib/financial/repository";
import {
  getFiscalDashboard,
  hasApprovedFiscalSettings,
  recordFiscalSettingsReview,
} from "@/lib/fiscal/repository";

const legacy = "collab-pricing-v1";
const current = NET_MARGIN_CALCULATION_VERSION;

type Row = Record<string, unknown>;
type FiscalStatus =
  | "validated"
  | "pending_accounting_validation"
  | "incomplete";
function project(row: Row, fields: string): unknown[] {
  return fields.split(", ").map((field) => {
    const column = /"([^"]+)"$/u.exec(field)?.[1];
    assert.ok(column, field);
    return row[column] ?? null;
  });
}

function simulatedFinance(
  rows: Record<string, Row>,
  fiscalStatus?: FiscalStatus,
  hasFiscalSchema = true,
) {
  const writes: { query: string; params: unknown[] }[] = [];
  const reads: string[] = [];
  const settings: Row | null = fiscalStatus
    ? {
        id: "settings-fixture",
        scope: "primary",
        status: fiscalStatus,
        city: "Cidade de teste",
        issuer_environment: "homologation",
        created_at: "2000-01-01T00:00:00Z",
        updated_at: "2000-01-01T00:00:00Z",
        updated_by_user_id: "admin",
      }
    : null;
  const reviewEvents: { action: unknown; actor: unknown; details: Row }[] = [];
  const client = {
    options: { parsers: {}, serializers: {} },
    begin: async (run: (sql: Sql) => Promise<unknown>) =>
      run(client as unknown as Sql),
    unsafe(raw: string, params: unknown[]) {
      const query = raw.replace(/\s+/gu, " ").trim().toLowerCase();
      let result: unknown[] = [];
      if (query.startsWith("select to_regclass(")) {
        result = [{ ready: hasFiscalSchema }];
      } else if (query.startsWith("select pg_advisory_xact_lock(")) {
        result = [];
      } else if (query.startsWith("select sum(")) {
        result = [[null]];
      } else if (query.startsWith("select ")) {
        const match = /^select (.+?) from "([^"]+)"/u.exec(query);
        assert.ok(match, query);
        const [, projection, table] = match;
        reads.push(table);
        if (table === "fiscal_settings") {
          const lockedForFinance = query.includes("for share");
          if (lockedForFinance)
            assert.deepEqual(params.slice(0, 2), ["primary", "validated"]);
          if (
            settings &&
            (!lockedForFinance || settings.status === "validated")
          ) {
            result = [project(settings, projection)];
          }
        } else if (table === "financial_audit_events") {
          const [entityType, entityId, action, revision] = params;
          assert.equal(entityType, "fiscal_settings");
          assert.equal(entityId, settings?.id);
          const event = reviewEvents.find(
            (item) =>
              item.action === action && item.details.revision === revision,
          );
          if (event)
            result = [
              [event.details, "ADMIN sintético", "2000-01-02T00:00:00Z"],
            ];
        } else if (rows[table]) {
          result = [project(rows[table], projection)];
        }
      } else {
        assert.match(query, /^(insert into|update) "/u);
        writes.push({ query, params });
        if (query.startsWith('update "fiscal_settings"')) {
          assert.ok(settings);
          assert.equal(params[2], settings.id);
          settings.status = params[0];
          settings.updated_by_user_id = params[1];
          settings.updated_at = new Date(
            Date.UTC(2000, 0, 2, 0, 0, reviewEvents.length),
          ).toISOString();
          result = [project(settings, query.split(" returning ")[1])];
        } else if (
          query.startsWith('insert into "financial_audit_events"') &&
          params[2] === "fiscal_settings"
        ) {
          assert.equal(typeof params[4], "string");
          reviewEvents.push({
            actor: params[0],
            action: params[1],
            details: JSON.parse(String(params[4])),
          });
        }
      }
      return Object.assign(Promise.resolve(result), {
        values: async () => result,
      });
    },
  };
  return {
    database: drizzle({ client: client as unknown as Sql, schema }),
    writes,
    reads,
    settings,
    reviewEvents,
  };
}

function priceRows(version: string, scenario: Row = {}) {
  return {
    product_pricing_scenarios: {
      id: "scenario",
      cost_id: "cost",
      is_default: true,
      status: "pending_validation",
      calculation_version: version,
      payment_method: "pix",
      ...scenario,
    },
    product_financial_costs: {
      artist_cost_in_cents: 10_000,
      policy_id: "policy",
      product_id: "product",
    },
    financial_pricing_policies: { id: "policy" },
  };
}

test("aprova o preço v3 mesmo com taxas e tributos pendentes", async () => {
  const { database, writes, reads } = simulatedFinance(
    priceRows(CURRENT_PRICING_VERSION),
  );
  await validateProductPricingScenario(database, "scenario", "admin");
  const priceWrite = writes.find(({ query }) =>
    query.startsWith('update "products"'),
  );
  assert.equal(priceWrite?.params[0], 16_000);
  assert.ok(
    writes.some(
      ({ query, params }) =>
        query.startsWith('update "product_pricing_scenarios"') &&
        params.includes("validated") &&
        params.includes(null),
    ),
  );
  assert.ok(!reads.includes("financial_charge_rules"));
});

test("rascunho legado, cenário fora do padrão e regra inválida ficam sem escrita", async () => {
  for (const [version, scenario] of [
    [legacy, {}],
    [current, {}],
    [CURRENT_PRICING_VERSION, { is_default: false }],
    [CURRENT_PRICING_VERSION, { payment_fee_rule_id: "rule-not-approved" }],
  ] as const) {
    const { database, writes } = simulatedFinance(priceRows(version, scenario));
    await assert.rejects(
      validateProductPricingScenario(database, "scenario", "admin"),
    );
    assert.deepEqual(writes, []);
  }
});

const reconciliation = {
  snapshotId: "snapshot",
  idempotencyKey: "fixture-conciliation",
  actualPaymentFeeInCents: 300,
  actualTaxInCents: 40,
  netReceivedInCents: 14_640,
  netMargin: {
    withholdingInCents: 60,
    operatingExpenseInCents: 99,
    fiscalReference: "evidência sintética",
  },
  confirmedAt: new Date("2026-12-02T10:00:00Z"),
  reference: "extrato sintético",
};
const payout = {
  payableId: "payable",
  idempotencyKey: "fixture-payout",
  amountInCents: 450,
  paidAt: reconciliation.confirmedAt,
  reference: "comprovante sintético",
};

function paymentRows(version: string, status = "reconciled") {
  return {
    financial_order_snapshots: {
      id: "snapshot",
      calculation_version: version,
      reconciliation_status: status,
      provider_status: "approved",
      funds_available_at: reconciliation.confirmedAt.toISOString(),
      merchandise_amount_in_cents: 14_000,
      transaction_amount_in_cents: 15_000,
      artist_cost_in_cents: 10_000,
      commercial_addition_in_cents: 4_000,
      actual_payment_fee_in_cents: 300,
      provider_withholding_in_cents: 60,
      net_received_in_cents: 14_640,
      refunded_amount_in_cents: 0,
    },
    financial_payables: {
      id: "payable",
      snapshot_id: "snapshot",
      status: "eligible",
      amount_in_cents: 1750,
    },
  };
}

test("referência fiscal e elegibilidade anterior não substituem aprovação no banco", async () => {
  for (const version of [legacy, current]) {
    for (const status of [
      undefined,
      "pending_accounting_validation",
      "incomplete",
      "validated",
    ] as const) {
      const { database, writes } = simulatedFinance(
        paymentRows(version),
        status,
      );
      await assert.rejects(
        reconcileFinancialSnapshot(database, reconciliation, "admin"),
        /configuração fiscal/u,
      );
      await assert.rejects(
        recordFinancialPayout(database, payout, "admin"),
        /configuração fiscal/u,
      );
      assert.deepEqual(writes, []);
    }
  }
  const { database, writes } = simulatedFinance(
    paymentRows(current),
    undefined,
    false,
  );
  await assert.rejects(
    reconcileFinancialSnapshot(database, reconciliation, "admin"),
    /configuração fiscal/u,
  );
  assert.deepEqual(writes, []);
});

async function reviewInput(
  database: ReturnType<typeof simulatedFinance>["database"],
) {
  const { settingsRevision } = await getFiscalDashboard(database);
  assert.ok(settingsRevision);
  return {
    revision: settingsRevision,
    decision: "approved" as const,
    accountant: "Contabilidade sintética",
    reviewedOn: "2000-01-01",
    reference: "parecer sintético",
  };
}

test("a aprovação exige evidência e vale apenas para a revisão analisada", async () => {
  const fixture = simulatedFinance({}, "pending_accounting_validation");
  const { database, settings, reviewEvents } = fixture;
  const oldReview = await reviewInput(database);
  await assert.rejects(
    recordFiscalSettingsReview(
      database,
      { ...oldReview, reference: "" },
      "admin",
    ),
    /campos fiscais/u,
  );
  await assert.rejects(
    recordFiscalSettingsReview(
      database,
      { ...oldReview, reviewedOn: "2000-02-30" },
      "admin",
    ),
    /campos fiscais/u,
  );
  assert.ok(settings);
  settings.city = "Outra cidade";
  await assert.rejects(
    recordFiscalSettingsReview(database, oldReview, "admin"),
    /configuração mudou/u,
  );
  assert.equal(fixture.writes.length, 0);
  assert.equal(await hasApprovedFiscalSettings(database), false);

  const review = await reviewInput(database);
  await recordFiscalSettingsReview(database, review, "admin-registrou");
  assert.equal(await hasApprovedFiscalSettings(database), true);
  const { settingsReview } = await getFiscalDashboard(database);
  assert.equal(settingsReview?.decision, "approved");
  assert.equal(settingsReview?.accountant, review.accountant);
  assert.equal(settingsReview?.reviewedOn, review.reviewedOn);
  assert.equal(settingsReview?.reference, review.reference);
  assert.equal(reviewEvents[0]?.actor, "admin-registrou");
  assert.ok(settingsReview?.recordedAt);
  await assert.rejects(
    recordFiscalSettingsReview(database, review, "admin"),
    /configuração mudou/u,
  );
  assert.equal(reviewEvents.length, 1);

  settings.city = "Revisão divergente";
  assert.equal(await hasApprovedFiscalSettings(database), false);
  assert.equal(
    (await getFiscalDashboard(database)).metrics?.configurationPending,
    1,
  );
});

test("rejeição registrada bloqueia repasses e exige novo encaminhamento", async () => {
  const { database, settings, reviewEvents } = simulatedFinance(
    paymentRows(current),
    "pending_accounting_validation",
  );
  const review = await reviewInput(database);
  await recordFiscalSettingsReview(
    database,
    { ...review, decision: "rejected" },
    "admin",
  );
  assert.equal(
    (await getFiscalDashboard(database)).settingsReview?.decision,
    "rejected",
  );
  assert.equal(await hasApprovedFiscalSettings(database), false);
  await assert.rejects(
    recordFinancialPayout(database, payout, "admin"),
    /configuração fiscal/u,
  );
  await assert.rejects(
    recordFiscalSettingsReview(database, await reviewInput(database), "admin"),
    /configuração mudou/u,
  );
  assert.ok(settings);
  settings.status = "pending_accounting_validation";
  assert.equal((await getFiscalDashboard(database)).settingsReview, null);
  await recordFiscalSettingsReview(
    database,
    await reviewInput(database),
    "admin",
  );
  assert.equal(await hasApprovedFiscalSettings(database), true);
  assert.equal(reviewEvents.length, 2);
});

test("aprovação fiscal permite calcular parcelas, mas registro de repasse ainda exige conciliação", async () => {
  const pending = simulatedFinance(
    paymentRows(current, "pending"),
    "pending_accounting_validation",
  );
  await recordFiscalSettingsReview(
    pending.database,
    await reviewInput(pending.database),
    "admin",
  );
  pending.writes.length = 0;
  await assert.rejects(
    recordFinancialPayout(pending.database, payout, "admin"),
    /conciliação/u,
  );
  assert.equal(pending.writes.length, 0);
  assert.deepEqual(
    await reconcileFinancialSnapshot(pending.database, reconciliation, "admin"),
    { idempotent: false },
  );
  const shares = pending.writes.find(({ query }) =>
    query.startsWith('insert into "financial_payables"'),
  );
  assert.equal(shares?.params.filter((amount) => amount === 1750).length, 2);
  const reconciled = simulatedFinance(
    paymentRows(current),
    "pending_accounting_validation",
  );
  await recordFiscalSettingsReview(
    reconciled.database,
    await reviewInput(reconciled.database),
    "admin",
  );
  assert.deepEqual(
    await recordFinancialPayout(reconciled.database, payout, "admin"),
    { idempotent: false },
  );
  assert.ok(
    reconciled.writes.some(({ query }) =>
      query.startsWith('insert into "financial_payouts"'),
    ),
  );
});
