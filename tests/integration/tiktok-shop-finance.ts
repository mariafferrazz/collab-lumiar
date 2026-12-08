import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql as sqlFragment } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import {
  getFiscalDashboard,
  recordFiscalSettingsReview,
} from "@/lib/fiscal/repository";
import { createTikTokShopClient } from "@/lib/server/tiktok-shop/client";
import {
  readTikTokOrderReconciliation,
  reconcileTikTokFinancialOrder,
} from "@/lib/server/tiktok-shop/finance-reconciliation";
import {
  readTikTokFinancialEntries,
  readTikTokFinancialStatements,
  synchronizeTikTokFinance,
} from "@/lib/server/tiktok-shop/finance-store";

export async function checkTikTokFinance(sql: Sql) {
  const env = {
    TIKTOK_SHOP_ENABLED: "true",
    TIKTOK_SHOP_FINANCE_ENABLED: "false",
    TIKTOK_SHOP_APP_KEY: "MOCK_FINANCE_KEY",
    TIKTOK_SHOP_APP_SECRET: "MOCK_FINANCE_SECRET",
  };
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, env);
  try {
    const db = drizzle({ client: sql, schema });
    const actor = randomUUID();
    const connection = randomUUID();
    const internalOrder = randomUUID();
    const order = "919001";
    await sql`INSERT INTO "user" (id, role, name, email)
      VALUES (${actor}, 'ADMIN', '[MOCK] Financeiro', 'tiktok-finance@example.invalid')`;
    await sql`INSERT INTO sales_channel_connections (id, channel_code, environment, external_shop_id, status)
      VALUES (${connection}, 'tiktok_shop', 'sandbox', '919010', 'active')`;
    await sql`INSERT INTO orders (id, status, payment_provider, merchandise_subtotal_in_cents, shipping_amount_in_cents, total_amount_in_cents)
      VALUES (${internalOrder}, 'delivered', 'tiktok_shop', 19001, 500, 19501)`;
    await sql`INSERT INTO sales_channel_orders (connection_id, external_order_id, order_id, external_status)
      VALUES (${connection}, ${order}, ${internalOrder}, 'DELIVERED')`;
    const saleStatement = "919101";
    const refundStatement = "919102";
    const badStatement = "919103";
    const duplicateStatement = "919104";
    const at = Date.UTC(2026, 10, 10) / 1000;
    const readInput = {
      start: "2026-11-10",
      end: "2026-11-10",
      actorId: actor,
    };
    let showRefund = false;
    let showBad = false;
    let showDuplicate = false;
    let changed = false;
    let partial = false;
    let isPaid = false;
    let calls = 0;
    const sale = {
      id: "919201",
      order_id: order,
      type: "ORDER",
      settlement_amount: "150.01",
      revenue_amount: "190.01",
      shipping_cost_amount: "-5",
      fee_tax_amount: "-35",
      revenue_breakdown: {
        subtotal_before_discount_amount: "200.01",
        seller_discount_amount: "-10",
      },
      shipping_cost_breakdown: { actual_shipping_fee_amount: "-5" },
      fee_tax_breakdown: {
        fee: {
          platform_commission_amount: "-20",
          affiliate_commission_amount: "-12",
          transaction_fee_amount: "-3",
        },
      },
      supplementary_component: { platform_discount_amount: "-9" },
    };
    const refund = {
      id: "919202",
      order_id: order,
      type: "ORDER",
      settlement_amount: "-18",
      revenue_amount: "-20",
      shipping_cost_amount: "-1",
      fee_tax_amount: "3",
      revenue_breakdown: {
        refund_subtotal_before_discount_amount: "-25",
        seller_discount_refund_amount: "5",
      },
      supplementary_component: { customer_refund_amount: "-20" },
    };
    const adjustment = {
      id: "919203",
      adjustment_order_id: order,
      adjustment_id: "919303",
      type: "SHIPPING_FEE_ADJUSTMENT",
      settlement_amount: "-10",
      adjustment_amount: "-10",
    };
    const reserve = {
      id: "919204",
      associated_order_id: "919099",
      reserve_id: "919304",
      type: "RESERVE",
      reserve_amount: "-2",
    };
    const provider = createTikTokShopClient(async (url, init) => {
      calls++;
      const request = new URL(String(url));
      assert.equal(init?.method, "GET");
      assert.equal(
        request.searchParams.get("shop_cipher"),
        "MOCK_FINANCE_CIPHER",
      );
      const ok = (data: unknown) => Response.json({ code: 0, data });
      if (request.pathname === "/finance/202309/statements") {
        assert.equal(request.searchParams.get("sort_field"), "statement_time");
        assert.equal(Number(request.searchParams.get("statement_time_ge")), at);
        assert.equal(
          Number(request.searchParams.get("statement_time_lt")),
          at + 86400,
        );
        const header = (id: string, amount: string) => ({
          id,
          statement_time: at,
          currency: "BRL",
          settlement_amount: amount,
          payment_status: isPaid ? "PAID" : "PROCESSING",
          payment_id: isPaid ? "9190010" : "",
          payment_time: isPaid ? at + 900 : 0,
        });
        if (request.searchParams.get("page_token") === "next-statements") {
          return ok({
            statements: [
              ...(showRefund ? [header(refundStatement, "-18")] : []),
              ...(showBad ? [header(badStatement, "16")] : []),
              ...(showDuplicate ? [header(duplicateStatement, "140.01")] : []),
            ],
          });
        }
        return ok({
          statements: [header(saleStatement, "140.01")],
          next_page_token: "next-statements",
        });
      }
      const id = request.pathname.split("/").at(-2);
      const month = {
        id,
        status: "SETTLED",
        currency: "BRL",
        create_time: at,
        total_count: 3,
        total_settlement_amount: "140.01",
        total_reserve_amount: "-2",
        payable_amount: "138.01",
        total_settlement_breakdown: {
          total_revenue_amount: "190.01",
          total_shipping_cost_amount: "-5",
          total_fee_tax_amount: "-35",
          total_adjustment_amount: "-10",
        },
      };
      assert.equal(request.searchParams.get("sort_field"), "order_create_time");
      if (id === saleStatement || id === duplicateStatement) {
        const currentSale = changed
          ? {
              ...sale,
              supplementary_component: { platform_discount_amount: "-8" },
            }
          : sale;
        return request.searchParams.get("page_token") === "next-entries"
          ? ok({
              ...month,
              transactions: partial
                ? [adjustment]
                : [currentSale, adjustment, reserve],
            })
          : ok({
              ...month,
              transactions: [currentSale],
              next_page_token: "next-entries",
            });
      }
      if (id === refundStatement)
        return ok({
          ...month,
          total_count: 1,
          total_settlement_amount: "-18",
          total_reserve_amount: "0",
          payable_amount: "-18",
          total_settlement_breakdown: {
            total_revenue_amount: "-20",
            total_shipping_cost_amount: "-1",
            total_fee_tax_amount: "3",
            total_adjustment_amount: "0",
          },
          transactions: [refund],
        });
      assert.equal(id, badStatement);
      return ok({
        ...month,
        total_count: 1,
        total_settlement_amount: "16",
        total_reserve_amount: "0",
        payable_amount: "16",
        total_settlement_breakdown: {
          total_revenue_amount: "16",
          total_shipping_cost_amount: "0",
          total_fee_tax_amount: "0",
          total_adjustment_amount: "0",
        },
        transactions: [
          {
            id: "919205",
            type: "REBATE",
            adjustment_id: "919305",
            adjustment_amount: "15",
          },
        ],
      });
    });
    const loadAccess = async () => ({
      provider,
      connectionId: connection,
      accessToken: "MOCK_ACCESS",
      shopCipher: "MOCK_FINANCE_CIPHER",
    });
    const sync = () => synchronizeTikTokFinance(db, loadAccess, readInput);
    const read = () =>
      readTikTokOrderReconciliation(db, connection, internalOrder);
    const statements = () =>
      readTikTokFinancialStatements(db, connection, { from: null, to: null });
    await assert.rejects(sync(), { code: "TIKTOK_FINANCE_DISABLED" });
    assert.equal(calls, 0);
    process.env.TIKTOK_SHOP_FINANCE_ENABLED = "true";
    partial = true;
    assert.deepEqual(await sync(), {
      imported: 0,
      unchanged: 0,
      review: 0,
      failed: 1,
    });
    assert.equal((await statements()).length, 0);
    partial = false;
    assert.deepEqual(await sync(), {
      imported: 1,
      unchanged: 0,
      review: 0,
      failed: 0,
    });
    assert.equal((await read())?.issue, "STATEMENT_UNPAID");
    isPaid = true;
    assert.deepEqual(await sync(), {
      imported: 0,
      unchanged: 1,
      review: 0,
      failed: 0,
    });
    const statement = (await statements())[0];
    assert.equal(statement.payment_status, "PAID");
    assert.equal(statement.amounts.settlement, 14001);
    assert.equal(statement.amounts.payable, 13801);
    const entries = await readTikTokFinancialEntries(
      db,
      connection,
      saleStatement,
    );
    assert.equal(entries.length, 3);
    assert.equal(entries[0]?.order_id, internalOrder);
    assert.equal(
      entries[0]?.amounts.feeBreakdown.affiliate_commission_amount,
      -1200,
    );
    assert.equal(
      entries[0]?.amounts.supplementary.platform_discount_amount,
      -900,
    );

    const selected = await read();
    assert.equal(selected?.issue, null);
    assert.equal(selected?.artistShareInCents, 11401);
    await sql`
      INSERT INTO tiktok_financial_reviews (
        connection_id, external_order_id, evidence_hash, command_hash, actor_user_id, evidence
      ) VALUES (
        ${connection}, ${order}, ${"a".repeat(64)}, ${"b".repeat(64)}, ${actor}, '{"version":1}'::jsonb
      )
    `;
    assert.equal((await read())?.hasOutdatedReview, true);
    assert.equal((await read())?.review, null);
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.execute(sqlFragment`
          INSERT INTO tiktok_financial_entries
            (connection_id, external_statement_id, external_transaction_id, kind, reported_type, amounts)
          VALUES (${connection}, ${saleStatement}, '919999', 'reserve', 'RESERVE', '{"reserve":-200}'::jsonb)
        `);
        assert.equal(
          (await readTikTokOrderReconciliation(tx, connection, internalOrder))
            ?.issue,
          "STATEMENT_RESERVE_UNALLOCATED",
        );
        throw new Error("ROLLBACK_MOCK_RESERVE");
      }),
      /ROLLBACK_MOCK_RESERVE/u,
    );
    const input = {
      connectionId: connection,
      orderId: internalOrder,
      actorId: actor,
      evidenceHash: selected?.evidenceHash,
      additionalTax: "3,00",
      outsideExpenses: "2,00",
      fiscalReference: "[MOCK] apuração fiscal",
      confirmed: true,
    };
    await assert.rejects(reconcileTikTokFinancialOrder(db, input), {
      code: "FISCAL_APPROVAL_REQUIRED",
    });
    await db.insert(schema.fiscalSettings).values({
      legalName: "Emitente [MOCK] TikTok",
      cnpj: "00000000000000",
      postalCode: "28616000",
      street: "Rua sintética",
      number: "1",
      neighborhood: "Centro",
      city: "Nova Friburgo",
      stateCode: "RJ",
      taxRegimeCode: "fixture",
      taxRegimeDescription: "Regime sintético",
      defaultOperationNature: "Operação simulada",
      issuerProvider: "fixture",
      issuerEnvironment: "homologation",
      status: "pending_accounting_validation",
      updatedByUserId: actor,
    });
    const { settingsRevision } = await getFiscalDashboard(db);
    assert.ok(settingsRevision);
    await recordFiscalSettingsReview(
      db,
      {
        revision: settingsRevision,
        decision: "approved",
        accountant: "Contabilidade [MOCK]",
        reviewedOn: "2026-11-10",
        reference: "Parecer [MOCK] TikTok",
      },
      actor,
    );
    const reviews = await Promise.all([
      reconcileTikTokFinancialOrder(db, input),
      reconcileTikTokFinancialOrder(db, input),
    ]);
    assert.equal(reviews.filter(({ inserted }) => inserted).length, 1);
    assert.deepEqual(reviews[0]?.share, {
      marginInCents: 2100,
      developerShareInCents: 1050,
      organizerShareInCents: 1050,
      artistShareInCents: 11401,
      settlementSurplusInCents: 0,
      residualInCents: 0,
    });
    assert.ok((await read())?.review);

    const [afterSale] = await sql<{ id: string }[]>`
      INSERT INTO tiktok_after_sales (connection_id, external_order_id, order_id, kind, external_case_id, external_status, external_type, external_updated_at)
      VALUES (${connection}, ${order}, ${internalOrder}, 'return', '919400', 'RETURN_OR_REFUND_REQUEST_COMPLETE', 'REFUND', now()) RETURNING id
    `;
    await sql`INSERT INTO tiktok_after_sale_refunds (after_sale_id, amount_in_cents, confirmed_at) VALUES (${afterSale.id}, 2000, now())`;
    assert.equal((await read())?.issue, "REFUND_NOT_RECONCILED");
    assert.equal((await read())?.review, null);
    showRefund = true;
    showBad = true;
    showDuplicate = true;
    assert.deepEqual(await sync(), {
      imported: 1,
      unchanged: 1,
      review: 1,
      failed: 1,
    });
    assert.equal((await statements()).length, 3);
    assert.equal(
      (await statements()).find(({ id }) => id === badStatement)?.issue,
      "STATEMENT_TOTALS_DIVERGE",
    );
    const reconciled = await read();
    assert.equal(reconciled?.issue, null);
    assert.equal(reconciled?.settlementInCents, 12201);
    assert.equal(reconciled?.artistShareInCents, 11401);
    assert.equal(reconciled?.marketplaceRefundInCents, 2000);
    assert.equal(reconciled?.hasOutdatedReview, true);
    await assert.rejects(reconcileTikTokFinancialOrder(db, input), {
      code: "FINANCIAL_EVIDENCE_CHANGED",
    });
    await assert.rejects(
      reconcileTikTokFinancialOrder(db, {
        ...input,
        evidenceHash: reconciled?.evidenceHash,
        additionalTax: "6,01",
      }),
      { code: "INSUFFICIENT_MARGIN" },
    );
    const next = await reconcileTikTokFinancialOrder(db, {
      ...input,
      evidenceHash: reconciled?.evidenceHash,
    });
    assert.equal(next.share.marginInCents, 300);
    assert.equal(next.share.artistShareInCents, 11401);
    assert.equal(next.share.developerShareInCents, 150);
    assert.equal(next.share.organizerShareInCents, 150);
    const [legacy] = await sql`
      SELECT evidence FROM tiktok_financial_reviews
      WHERE connection_id = ${connection} AND command_hash = ${"b".repeat(64)}
    `;
    assert.deepEqual(legacy.evidence, { version: 1 });
    assert.equal(
      (
        await sql`SELECT 1 FROM financial_payables p JOIN financial_order_snapshots s ON s.id = p.snapshot_id WHERE s.order_id = ${internalOrder}`
      ).length,
      0,
    );
    changed = true;
    await sync();
    assert.equal((await read())?.issue, "STATEMENT_REVIEW_REQUIRED");
    assert.equal((await read())?.review, null);
    assert.equal(
      (await readTikTokFinancialEntries(db, connection, saleStatement))[0]
        ?.amounts.supplementary.platform_discount_amount,
      -900,
    );
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
