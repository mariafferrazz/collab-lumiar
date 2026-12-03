import { createHash } from "node:crypto";

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type * as schema from "@/db/schema";
import { user } from "@/db/schema/auth";
import { products } from "@/db/schema/catalog";
import {
  financialAuditEvents,
  productFinancialCosts,
  productPricingScenarios,
} from "@/db/schema/financial";
import {
  fiscalDocumentEvents,
  fiscalDocumentItems,
  fiscalDocuments,
  fiscalSettings,
  productFiscalProfiles,
} from "@/db/schema/fiscal";
import { orderItems, orders } from "@/db/schema/orders";
import { paymentAttempts } from "@/db/schema/payments";
import { AdminOperationError } from "@/lib/admin/types";
import type { FiscalIssuerAuthorization } from "@/lib/fiscal/issuer";
import {
  type FiscalDocumentDraftInput,
  type FiscalSettingsInput,
  type FiscalSettingsReviewInput,
  type ProductFiscalProfileInput,
  validateFiscalSettingsReviewInput,
} from "@/lib/fiscal/validation";

export type FiscalDatabase = PostgresJsDatabase<typeof schema>;

const SALE_ORDER_STATUSES = [
  "paid",
  "preparing_shipment",
  "shipped",
  "delivered",
] as const;

function operationError(
  code: ConstructorParameters<typeof AdminOperationError>[0],
  message: string,
): never {
  throw new AdminOperationError(code, message);
}

function payloadSha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function fiscalSchemaAvailable(
  database: Pick<FiscalDatabase, "execute">,
): Promise<boolean> {
  const rows = await database.execute<{ ready: boolean }>(sql`
    SELECT
      to_regclass('public.fiscal_settings') IS NOT NULL
      AND to_regclass('public.financial_audit_events') IS NOT NULL
      AND to_regclass('public.product_fiscal_profiles') IS NOT NULL
      AND to_regclass('public.fiscal_documents') IS NOT NULL
      AND to_regclass('public.fiscal_document_items') IS NOT NULL
      AND to_regclass('public.fiscal_document_events') IS NOT NULL AS ready
  `);
  return rows[0]?.ready === true;
}

type FiscalSettings = typeof fiscalSettings.$inferSelect;

const fiscalReviewActions = {
  approved: "fiscal.settings_approved",
  rejected: "fiscal.settings_rejected",
} as const;

function fiscalSettingsRevision(settings: FiscalSettings): string {
  return payloadSha256(
    Object.entries(settings).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  );
}

async function readFiscalSettingsReview(
  database: Pick<FiscalDatabase, "select">,
  settings: FiscalSettings,
  revision: string,
) {
  const decision =
    settings.status === "validated"
      ? "approved"
      : settings.status === "incomplete"
        ? "rejected"
        : null;
  if (!decision) return null;
  const [event] = await database
    .select({
      details: financialAuditEvents.details,
      recordedBy: user.name,
      recordedAt: financialAuditEvents.createdAt,
    })
    .from(financialAuditEvents)
    .innerJoin(user, eq(user.id, financialAuditEvents.actorUserId))
    .where(
      and(
        eq(financialAuditEvents.entityType, "fiscal_settings"),
        eq(financialAuditEvents.entityId, settings.id),
        eq(financialAuditEvents.action, fiscalReviewActions[decision]),
        eq(sql<string>`${financialAuditEvents.details}->>'revision'`, revision),
      ),
    )
    .orderBy(desc(financialAuditEvents.createdAt))
    .limit(1);
  if (!event) return null;
  const review = validateFiscalSettingsReviewInput({
    ...event.details,
    decision,
    revision,
  });
  if (!review.success) return null;
  return {
    ...review.data,
    recordedBy: event.recordedBy,
    recordedAt: event.recordedAt,
  };
}

// The shared lock keeps approval consistent with financial writes and fiscal edits.
export async function hasApprovedFiscalSettings(
  transaction: Pick<FiscalDatabase, "execute" | "select">,
): Promise<boolean> {
  if (!(await fiscalSchemaAvailable(transaction))) return false;
  const [settings] = await transaction
    .select()
    .from(fiscalSettings)
    .where(
      and(
        eq(fiscalSettings.scope, "primary"),
        eq(fiscalSettings.status, "validated"),
      ),
    )
    .limit(1)
    .for("share");
  if (settings?.status !== "validated") return false;
  const review = await readFiscalSettingsReview(
    transaction,
    settings,
    fiscalSettingsRevision(settings),
  );
  return review?.decision === "approved";
}

export async function getFiscalDashboard(database: FiscalDatabase) {
  if (!(await fiscalSchemaAvailable(database))) {
    return {
      available: false as const,
      settings: null,
      settingsRevision: null,
      settingsReview: null,
      products: [],
      ordersWithoutDocument: [],
      documents: [],
      events: [],
      metrics: null,
    };
  }

  const [settingsRows, productRows, pendingOrders, documents, events] =
    await Promise.all([
      database.select().from(fiscalSettings).limit(1),
      database
        .select({
          id: products.id,
          name: products.name,
          publicationStatus: products.publicationStatus,
          fiscalStatus: productFiscalProfiles.status,
          ncm: productFiscalProfiles.ncm,
          cest: productFiscalProfiles.cest,
          originCode: productFiscalProfiles.originCode,
          defaultCfop: productFiscalProfiles.defaultCfop,
          commercialUnit: productFiscalProfiles.commercialUnit,
          additionalInformation: productFiscalProfiles.additionalInformation,
        })
        .from(products)
        .leftJoin(
          productFiscalProfiles,
          eq(productFiscalProfiles.productId, products.id),
        )
        .orderBy(asc(products.name))
        .limit(500),
      database
        .select({
          id: orders.id,
          status: orders.status,
          totalAmountInCents: orders.totalAmountInCents,
          paidAt: orders.paidAt,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .leftJoin(fiscalDocuments, eq(fiscalDocuments.orderId, orders.id))
        .where(
          and(
            inArray(orders.status, [...SALE_ORDER_STATUSES]),
            isNull(fiscalDocuments.id),
          ),
        )
        .orderBy(desc(orders.createdAt))
        .limit(100),
      database
        .select({
          id: fiscalDocuments.id,
          orderId: fiscalDocuments.orderId,
          documentType: fiscalDocuments.documentType,
          status: fiscalDocuments.status,
          documentNumber: fiscalDocuments.documentNumber,
          series: fiscalDocuments.series,
          issuedAt: fiscalDocuments.issuedAt,
          createdAt: fiscalDocuments.createdAt,
        })
        .from(fiscalDocuments)
        .orderBy(desc(fiscalDocuments.createdAt))
        .limit(200),
      database
        .select({
          id: fiscalDocumentEvents.id,
          fiscalDocumentId: fiscalDocumentEvents.fiscalDocumentId,
          kind: fiscalDocumentEvents.kind,
          source: fiscalDocumentEvents.source,
          previousStatus: fiscalDocumentEvents.previousStatus,
          nextStatus: fiscalDocumentEvents.nextStatus,
          occurredAt: fiscalDocumentEvents.occurredAt,
        })
        .from(fiscalDocumentEvents)
        .orderBy(desc(fiscalDocumentEvents.occurredAt))
        .limit(100),
    ]);

  const settings = settingsRows[0] ?? null;
  const settingsRevision = settings ? fiscalSettingsRevision(settings) : null;
  const settingsReview =
    settings && settingsRevision
      ? await readFiscalSettingsReview(database, settings, settingsRevision)
      : null;
  return {
    available: true as const,
    settings,
    settingsRevision,
    settingsReview,
    products: productRows,
    ordersWithoutDocument: pendingOrders,
    documents,
    events,
    metrics: {
      configurationPending: settingsReview?.decision === "approved" ? 0 : 1,
      productsPending: productRows.filter(
        ({ fiscalStatus }) => fiscalStatus !== "validated",
      ).length,
      ordersWithoutDocument: pendingOrders.length,
      documents: documents.length,
      authorizedDocuments: documents.filter(
        ({ status }) => status === "authorized",
      ).length,
      inconsistentDocuments: documents.filter(({ status }) =>
        new Set(["rejected", "error"]).has(status),
      ).length,
    },
  };
}

export async function saveFiscalSettings(
  database: FiscalDatabase,
  input: FiscalSettingsInput,
  actorUserId: string,
) {
  if (!(await fiscalSchemaAvailable(database))) {
    return operationError(
      "STORAGE_UNAVAILABLE",
      "A migration fiscal ainda não foi aplicada neste banco.",
    );
  }
  const values = {
    ...input,
    scope: "primary" as const,
    updatedByUserId: actorUserId,
  };
  const rows = await database
    .insert(fiscalSettings)
    .values(values)
    .onConflictDoUpdate({
      target: fiscalSettings.scope,
      set: { ...input, updatedByUserId: actorUserId },
    })
    .returning({ id: fiscalSettings.id, status: fiscalSettings.status });
  return rows[0];
}

export async function recordFiscalSettingsReview(
  database: FiscalDatabase,
  input: FiscalSettingsReviewInput,
  actorUserId: string,
) {
  const validated = validateFiscalSettingsReviewInput(input);
  if (!validated.success)
    return operationError("INVALID_INPUT", validated.message);
  if (!(await fiscalSchemaAvailable(database))) {
    return operationError(
      "STORAGE_UNAVAILABLE",
      "A estrutura fiscal está indisponível.",
    );
  }
  const review = validated.data;
  try {
    await database.transaction(async (transaction) => {
      const [settings] = await transaction
        .select()
        .from(fiscalSettings)
        .where(eq(fiscalSettings.scope, "primary"))
        .for("update");
      if (
        settings?.status !== "pending_accounting_validation" ||
        fiscalSettingsRevision(settings) !== review.revision
      ) {
        return operationError(
          "CONFLICT",
          "A configuração mudou ou deixou de aguardar análise. Confira a versão atual.",
        );
      }
      const [updated] = await transaction
        .update(fiscalSettings)
        .set({
          status: review.decision === "approved" ? "validated" : "incomplete",
          updatedByUserId: actorUserId,
        })
        .where(eq(fiscalSettings.id, settings.id))
        .returning();
      await transaction.insert(financialAuditEvents).values({
        actorUserId,
        action: fiscalReviewActions[review.decision],
        entityType: "fiscal_settings",
        entityId: settings.id,
        details: {
          revision: fiscalSettingsRevision(updated),
          accountant: review.accountant,
          reviewedOn: review.reviewedOn,
          reference: review.reference,
        },
      });
    });
  } catch (error) {
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    if (
      cause &&
      typeof cause === "object" &&
      "constraint_name" in cause &&
      cause.constraint_name === "fiscal_settings_validated_complete"
    ) {
      return operationError(
        "INVALID_INPUT",
        "Complete a configuração fiscal antes de registrar a aprovação.",
      );
    }
    throw error;
  }
}

export async function saveProductFiscalProfile(
  database: FiscalDatabase,
  input: ProductFiscalProfileInput,
  actorUserId: string,
) {
  if (!(await fiscalSchemaAvailable(database))) {
    return operationError(
      "STORAGE_UNAVAILABLE",
      "A migration fiscal ainda não foi aplicada neste banco.",
    );
  }
  const product = await database
    .select({ id: products.id })
    .from(products)
    .where(eq(products.id, input.productId))
    .limit(1);
  if (!product[0])
    return operationError("NOT_FOUND", "Produto não encontrado.");

  const { productId, ...profile } = input;
  const rows = await database
    .insert(productFiscalProfiles)
    .values({ productId, ...profile, updatedByUserId: actorUserId })
    .onConflictDoUpdate({
      target: productFiscalProfiles.productId,
      set: { ...profile, updatedByUserId: actorUserId },
    })
    .returning({
      productId: productFiscalProfiles.productId,
      status: productFiscalProfiles.status,
    });
  return rows[0];
}

export async function createFiscalDocumentDraft(
  database: FiscalDatabase,
  input: FiscalDocumentDraftInput,
  actorUserId: string,
) {
  if (!(await fiscalSchemaAvailable(database))) {
    return operationError(
      "STORAGE_UNAVAILABLE",
      "A migration fiscal ainda não foi aplicada neste banco.",
    );
  }

  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal:${input.orderId}`}, 0))`,
    );
    const existing = await transaction
      .select({ id: fiscalDocuments.id })
      .from(fiscalDocuments)
      .where(eq(fiscalDocuments.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (existing[0]) return { id: existing[0].id, idempotent: true };

    const [setting] = await transaction.select().from(fiscalSettings).limit(1);
    if (!setting) {
      return operationError(
        "INVALID_INPUT",
        "Cadastre primeiro a configuração fiscal do estabelecimento.",
      );
    }
    const [order] = await transaction
      .select({ id: orders.id, status: orders.status })
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .limit(1);
    if (!order) return operationError("NOT_FOUND", "Pedido não encontrado.");
    if (
      !SALE_ORDER_STATUSES.includes(
        order.status as (typeof SALE_ORDER_STATUSES)[number],
      )
    ) {
      return operationError(
        "INVALID_INPUT",
        "Somente pedidos com pagamento confirmado podem preparar documento fiscal.",
      );
    }
    const [payment] = await transaction
      .select({ id: paymentAttempts.id })
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.orderId, order.id),
          eq(paymentAttempts.status, "approved"),
        ),
      )
      .orderBy(desc(paymentAttempts.updatedAt))
      .limit(1);
    if (!payment) {
      return operationError(
        "INVALID_INPUT",
        "O pedido não possui pagamento aprovado verificável.",
      );
    }
    const items = await transaction
      .select({
        orderItemId: orderItems.id,
        productId: orderItems.productId,
        artistId: orderItems.artistId,
        productName: orderItems.productName,
        artistName: orderItems.artistName,
        sku: orderItems.sku,
        quantity: orderItems.quantity,
        unitAmountInCents: orderItems.unitPriceInCents,
        totalAmountInCents: orderItems.subtotalInCents,
        unitArtistCostInCents: productFinancialCosts.artistCostInCents,
        ncm: productFiscalProfiles.ncm,
        cest: productFiscalProfiles.cest,
        originCode: productFiscalProfiles.originCode,
        cfop: productFiscalProfiles.defaultCfop,
        commercialUnit: productFiscalProfiles.commercialUnit,
      })
      .from(orderItems)
      .innerJoin(
        productPricingScenarios,
        eq(productPricingScenarios.id, orderItems.pricingScenarioId),
      )
      .innerJoin(
        productFinancialCosts,
        eq(productFinancialCosts.id, productPricingScenarios.costId),
      )
      .leftJoin(
        productFiscalProfiles,
        eq(productFiscalProfiles.productId, orderItems.productId),
      )
      .where(eq(orderItems.orderId, order.id));
    if (!items.length) {
      return operationError(
        "INVALID_INPUT",
        "O pedido não possui itens comerciais válidos para conferência fiscal.",
      );
    }

    const inserted = await transaction
      .insert(fiscalDocuments)
      .values({
        orderId: order.id,
        fiscalSettingId: setting.id,
        paymentAttemptId: payment.id,
        documentType: input.documentType,
        idempotencyKey: input.idempotencyKey,
        createdByUserId: actorUserId,
        updatedByUserId: actorUserId,
      })
      .returning({ id: fiscalDocuments.id });
    const documentId = inserted[0]?.id;
    if (!documentId) {
      return operationError(
        "CONFLICT",
        "Não foi possível preparar o rascunho fiscal.",
      );
    }
    await transaction.insert(fiscalDocumentItems).values(
      items.map((item) => ({
        fiscalDocumentId: documentId,
        orderItemId: item.orderItemId,
        productId: item.productId,
        artistId: item.artistId,
        productName: item.productName,
        artistName: item.artistName,
        sku: item.sku,
        quantity: item.quantity,
        unitAmountInCents: item.unitAmountInCents,
        totalAmountInCents: item.totalAmountInCents,
        artistCostInCents: item.unitArtistCostInCents * item.quantity,
        ncm: item.ncm,
        cest: item.cest,
        originCode: item.originCode,
        cfop: item.cfop,
        commercialUnit: item.commercialUnit,
      })),
    );
    await transaction.insert(fiscalDocumentEvents).values({
      fiscalDocumentId: documentId,
      kind: "draft_created",
      source: "admin",
      previousStatus: null,
      nextStatus: "draft",
      actorUserId,
      idempotencyKey: `draft:${input.idempotencyKey}`,
      payloadSha256: payloadSha256({
        documentId,
        orderId: order.id,
        documentType: input.documentType,
      }),
      details: { itemCount: items.length, emissionRequested: false },
      occurredAt: new Date(),
    });
    return { id: documentId, idempotent: false };
  });
}

export async function recordTrustedFiscalAuthorization(
  database: FiscalDatabase,
  documentId: string,
  authorization: FiscalIssuerAuthorization,
): Promise<void> {
  await database.transaction(async (transaction) => {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal-document:${documentId}`}, 0))`,
    );
    const [document] = await transaction
      .select({ status: fiscalDocuments.status })
      .from(fiscalDocuments)
      .where(eq(fiscalDocuments.id, documentId))
      .limit(1);
    if (!document)
      return operationError("NOT_FOUND", "Documento fiscal não encontrado.");
    if (document.status !== "submitted") {
      return operationError(
        "CONFLICT",
        "Somente um documento submetido pode receber autorização confiável.",
      );
    }
    await transaction.insert(fiscalDocumentEvents).values({
      fiscalDocumentId: documentId,
      kind: "authorized",
      source: "issuer",
      previousStatus: "submitted",
      nextStatus: "authorized",
      actorUserId: null,
      issuerEventId: authorization.issuerEventId,
      idempotencyKey: `issuer:${authorization.issuerEventId}`,
      payloadSha256: authorization.payloadSha256,
      details: {},
      occurredAt: authorization.issuedAt,
    });
    await transaction
      .update(fiscalDocuments)
      .set({
        status: "authorized",
        issuerProvider: authorization.provider,
        issuerExternalId: authorization.externalId,
        documentNumber: authorization.documentNumber,
        series: authorization.series,
        accessKey: authorization.accessKey,
        authorizationProtocol: authorization.authorizationProtocol,
        issuedAt: authorization.issuedAt,
      })
      .where(eq(fiscalDocuments.id, documentId));
  });
}

function csvCell(value: unknown): string {
  let normalized = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@]/u.test(normalized)) normalized = `'${normalized}`;
  return `"${normalized.replaceAll('"', '""')}"`;
}

export async function exportFiscalAccountingCsv(
  database: FiscalDatabase,
): Promise<string> {
  const dashboard = await getFiscalDashboard(database);
  if (!dashboard.available) {
    return operationError(
      "STORAGE_UNAVAILABLE",
      "A migration fiscal ainda não foi aplicada neste banco.",
    );
  }
  const header = [
    "tipo_registro",
    "referencia",
    "status",
    "cnpj",
    "produto",
    "ncm",
    "cest",
    "origem",
    "cfop",
    "unidade",
    "pedido",
    "documento",
    "criado_em",
  ];
  const rows: unknown[][] = [header];
  if (dashboard.settings) {
    rows.push([
      "configuracao",
      dashboard.settings.legalName,
      dashboard.settings.status,
      dashboard.settings.cnpj,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      dashboard.settings.updatedAt.toISOString(),
    ]);
  }
  for (const product of dashboard.products) {
    rows.push([
      "produto",
      product.id,
      product.fiscalStatus ?? "incomplete",
      "",
      product.name,
      product.ncm,
      product.cest,
      product.originCode,
      product.defaultCfop,
      product.commercialUnit,
      "",
      "",
      "",
    ]);
  }
  for (const document of dashboard.documents) {
    rows.push([
      "documento",
      document.id,
      document.status,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      document.orderId,
      [document.documentNumber, document.series].filter(Boolean).join("/"),
      document.createdAt.toISOString(),
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}\r\n`;
}
