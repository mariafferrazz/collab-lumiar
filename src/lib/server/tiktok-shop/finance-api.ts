import "server-only";

import { createHash } from "node:crypto";
import type { OrderImportAccess } from "./order-detail";

export class TikTokFinanceError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function financialFingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function isTikTokFinancialId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{1,160}$/.test(value);
}

function identifier(value: unknown): string {
  if (!isTikTokFinancialId(value))
    throw new TikTokFinanceError("INVALID_FINANCIAL_ID");
  return value;
}

function optionalId(value: unknown) {
  return value == null || value === "" ? null : identifier(value);
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
  throw new TikTokFinanceError("INVALID_FINANCIAL_RESPONSE");
}

function array(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  throw new TikTokFinanceError("INVALID_FINANCIAL_RESPONSE");
}

function date(value: unknown) {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 253402300799
  )
    return new Date(value * 1000).toISOString();
  throw new TikTokFinanceError("INVALID_FINANCIAL_DATE");
}

function amount(value: unknown): number {
  if (typeof value !== "string")
    throw new TikTokFinanceError("INVALID_FINANCIAL_AMOUNT");
  const match = /^(-?)(\d{1,13})(?:\.(\d{1,2})0*)?$/.exec(value.trim());
  if (!match) throw new TikTokFinanceError("INVALID_FINANCIAL_AMOUNT");
  const cents =
    Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] && cents ? -cents : cents;
}

function optionalAmount(value: unknown) {
  return value == null || value === "" ? null : amount(value);
}

export function sumFinanceAmounts<T>(
  values: readonly T[],
  pick: (value: T) => number,
) {
  const total = values.reduce(
    (sum, value) => sum + BigInt(pick(value)),
    BigInt(0),
  );
  const result = Number(total);
  if (!Number.isSafeInteger(result))
    throw new TikTokFinanceError("FINANCIAL_TOTAL_OUT_OF_RANGE");
  return result;
}

function breakdown(source: unknown): Record<string, number> {
  if (source == null) return {};
  return Object.fromEntries(
    Object.entries(record(source))
      .filter(
        ([key, value]) =>
          /^[a-z][a-z_0-9]{0,90}$/.test(key) &&
          typeof value === "string" &&
          value.trim() !== "",
      )
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => [key, amount(value)]),
  );
}

type PaymentStatus = "PAID" | "SETTLED" | "FAILED" | "PROCESSING";

function readStatement(value: unknown) {
  const row = record(value);
  const status = row.payment_status;
  if (
    status !== "PAID" &&
    status !== "SETTLED" &&
    status !== "FAILED" &&
    status !== "PROCESSING"
  )
    throw new TikTokFinanceError("UNKNOWN_STATEMENT_STATUS");
  if (row.currency !== "BRL")
    throw new TikTokFinanceError("UNSUPPORTED_FINANCIAL_CURRENCY");
  return {
    id: identifier(row.id),
    statementAt: date(row.statement_time),
    paymentStatus: status as PaymentStatus,
    paymentId: optionalId(row.payment_id),
    paidAt: row.payment_time ? date(row.payment_time) : null,
    listedSettlement: amount(row.settlement_amount),
  };
}

export type ListedTikTokStatement = ReturnType<typeof readStatement>;

function parseStatementHeader(source: Record<string, unknown>) {
  const { id, create_time, status, currency, total_count } = source;
  if (currency !== "BRL")
    throw new TikTokFinanceError("UNSUPPORTED_FINANCIAL_CURRENCY");
  if (
    status !== "SETTLED" ||
    typeof total_count !== "number" ||
    !Number.isSafeInteger(total_count) ||
    total_count < 0
  )
    throw new TikTokFinanceError("INVALID_STATEMENT_HEADER");
  const components = record(source.total_settlement_breakdown);
  return {
    id: identifier(id),
    statementAt: date(create_time),
    count: total_count,
    amounts: {
      settlement: amount(source.total_settlement_amount),
      payable: amount(source.payable_amount),
      reserve: optionalAmount(source.total_reserve_amount) ?? 0,
      revenue: amount(components.total_revenue_amount),
      shipping: amount(components.total_shipping_cost_amount),
      feesAndTax: amount(components.total_fee_tax_amount),
      adjustment: amount(components.total_adjustment_amount),
    },
  };
}

export type TikTokStatementAmounts = ReturnType<
  typeof parseStatementHeader
>["amounts"];

function readEntry(value: unknown) {
  const row = record(value);
  const { type } = row;
  if (typeof type !== "string" || !type.trim() || type.length > 120)
    throw new TikTokFinanceError("INVALID_TRANSACTION_TYPE");
  const kind =
    type === "ORDER" ? "order" : type === "RESERVE" ? "reserve" : "adjustment";
  const feeTax =
    row.fee_tax_breakdown == null ? {} : record(row.fee_tax_breakdown);
  const sourceShipping =
    row.shipping_cost_breakdown == null
      ? {}
      : record(row.shipping_cost_breakdown);
  const adjustment = kind === "adjustment" ? amount(row.adjustment_amount) : 0;
  const reserve = kind === "reserve" ? amount(row.reserve_amount) : 0;
  const settlement =
    kind === "order"
      ? amount(row.settlement_amount)
      : kind === "adjustment"
        ? (optionalAmount(row.settlement_amount) ?? adjustment)
        : 0;
  return {
    id: identifier(row.id),
    type,
    kind,
    orderId:
      kind === "order"
        ? identifier(row.order_id)
        : optionalId(
            kind === "reserve"
              ? row.associated_order_id
              : row.adjustment_order_id,
          ),
    reference:
      kind === "adjustment"
        ? identifier(row.adjustment_id)
        : kind === "reserve"
          ? optionalId(row.reserve_id)
          : null,
    amounts: {
      settlement,
      adjustment,
      reserve,
      revenue: kind === "order" ? amount(row.revenue_amount) : 0,
      shipping: kind === "order" ? amount(row.shipping_cost_amount) : 0,
      feesAndTax: kind === "order" ? amount(row.fee_tax_amount) : 0,
      revenueBreakdown: breakdown(row.revenue_breakdown),
      shippingBreakdown: breakdown(sourceShipping),
      shippingSupplementary: breakdown(sourceShipping.supplementary_component),
      feeBreakdown: breakdown(feeTax.fee),
      taxBreakdown: breakdown(feeTax.tax),
      supplementary: breakdown(row.supplementary_component),
    },
  } as const;
}

export type TikTokFinancialEntry = ReturnType<typeof readEntry>;

function balances(
  entry: Pick<
    TikTokStatementAmounts,
    "revenue" | "shipping" | "feesAndTax" | "adjustment" | "settlement"
  >,
) {
  // Some report fields are signed, while the API also documents deduction magnitudes.
  const debits = sumFinanceAmounts(
    [entry.shipping, entry.feesAndTax, entry.adjustment],
    (value) => value,
  );
  return (
    entry.settlement === entry.revenue + debits ||
    entry.settlement === entry.revenue - debits
  );
}

export async function getTikTokStatements(
  access: OrderImportAccess,
  from: number,
  to: number,
) {
  const statements = new Map<string, ListedTikTokStatement>();
  for await (const { data } of access.provider.paginate("getStatements", {
    accessToken: access.accessToken,
    query: {
      shop_cipher: access.shopCipher,
      statement_time_ge: from,
      statement_time_lt: to,
      sort_field: "statement_time",
      sort_order: "ASC",
      page_size: 50,
    },
    maxPages: 10,
  })) {
    for (const value of array(record(data).statements)) {
      const statement = readStatement(value);
      const generatedAt = Date.parse(statement.statementAt) / 1000;
      if (generatedAt < from || generatedAt >= to)
        throw new TikTokFinanceError("STATEMENT_OUTSIDE_INTERVAL");
      const previous = statements.get(statement.id);
      if (
        previous &&
        financialFingerprint(previous) !== financialFingerprint(statement)
      )
        throw new TikTokFinanceError("STATEMENT_LIST_CHANGED");
      statements.set(statement.id, statement);
    }
  }
  return [...statements.values()];
}

export async function getTikTokStatementDetail(
  access: OrderImportAccess,
  statement: ListedTikTokStatement,
) {
  let header: ReturnType<typeof parseStatementHeader> | undefined;
  const entries = new Map<string, TikTokFinancialEntry>();
  for await (const { data } of access.provider.paginate(
    "getTransactionsByStatement",
    {
      params: { statement_id: statement.id },
      accessToken: access.accessToken,
      query: {
        shop_cipher: access.shopCipher,
        sort_field: "order_create_time",
        sort_order: "ASC",
        page_size: 100,
      },
      maxPages: 50,
    },
  )) {
    const page = record(data);
    const current = parseStatementHeader(page);
    if (
      current.id !== statement.id ||
      current.statementAt !== statement.statementAt ||
      (header && financialFingerprint(header) !== financialFingerprint(current))
    )
      throw new TikTokFinanceError("STATEMENT_HEADER_CHANGED");
    header = current;
    for (const value of array(page.transactions)) {
      const entry = readEntry(value);
      const previous = entries.get(entry.id);
      if (
        previous &&
        financialFingerprint(previous) !== financialFingerprint(entry)
      )
        throw new TikTokFinanceError("TRANSACTION_CHANGED_DURING_SYNC");
      entries.set(entry.id, entry);
    }
  }
  if (!header || header.count !== entries.size)
    throw new TikTokFinanceError("STATEMENT_INCOMPLETE");
  const sorted = [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
  const totals = header.amounts;
  const checkKeys = [
    "revenue",
    "shipping",
    "feesAndTax",
    "adjustment",
    "reserve",
    "settlement",
  ] as const;
  const matches =
    statement.listedSettlement === totals.settlement &&
    totals.payable === totals.settlement + totals.reserve &&
    checkKeys.every(
      (key) =>
        sumFinanceAmounts(sorted, (entry) => entry.amounts[key]) ===
        totals[key],
    ) &&
    balances(totals) &&
    sorted.every(({ kind, amounts }) => kind !== "order" || balances(amounts));
  return {
    statement,
    entries: sorted,
    amounts: totals,
    hash: financialFingerprint({ totals, entries: sorted }),
    issue: matches ? null : "STATEMENT_TOTALS_DIVERGE",
  };
}

export type TikTokStatementDetail = Awaited<
  ReturnType<typeof getTikTokStatementDetail>
>;
