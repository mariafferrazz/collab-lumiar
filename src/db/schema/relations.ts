import { relations } from "drizzle-orm";

import { artists } from "@/db/schema/artists";
import { account, session, user } from "@/db/schema/auth";
import { categories, productCategories, products } from "@/db/schema/catalog";
import { customerAddresses } from "@/db/schema/customers";
import {
  financialAuditEvents,
  financialChargeRules,
  financialPricingPolicies,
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
import { productVariations } from "@/db/schema/inventory";
import { shippingProfiles } from "@/db/schema/logistics";
import {
  artistImages,
  mediaAssets,
  mediaVariants,
  productImages,
  productMediaLinks,
} from "@/db/schema/media";
import {
  transactionalEmailAttempts,
  transactionalEmailOutbox,
} from "@/db/schema/notifications";
import {
  orderIdempotencyKeys,
  orderItems,
  orderStatusHistory,
  orders,
  stockReservations,
} from "@/db/schema/orders";
import {
  paymentAttempts,
  paymentStatusEvents,
  paymentWebhookEvents,
} from "@/db/schema/payments";

export const artistsRelations = relations(artists, ({ many }) => ({
  products: many(products),
  images: many(artistImages),
}));

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  addresses: many(customerAddresses),
  orders: many(orders),
  orderIdempotencyKeys: many(orderIdempotencyKeys),
  transactionalEmails: many(transactionalEmailOutbox),
}));

export const ordersRelations = relations(orders, ({ many, one }) => ({
  customer: one(user, {
    fields: [orders.customerUserId],
    references: [user.id],
  }),
  address: one(customerAddresses, {
    fields: [orders.addressId],
    references: [customerAddresses.id],
  }),
  items: many(orderItems),
  reservations: many(stockReservations),
  statusHistory: many(orderStatusHistory),
  idempotencyKeys: many(orderIdempotencyKeys),
  paymentAttempts: many(paymentAttempts),
  transactionalEmails: many(transactionalEmailOutbox),
}));

export const paymentAttemptsRelations = relations(
  paymentAttempts,
  ({ many, one }) => ({
    order: one(orders, {
      fields: [paymentAttempts.orderId],
      references: [orders.id],
    }),
    webhookEvents: many(paymentWebhookEvents),
    statusEvents: many(paymentStatusEvents),
  }),
);

export const paymentWebhookEventsRelations = relations(
  paymentWebhookEvents,
  ({ many, one }) => ({
    attempt: one(paymentAttempts, {
      fields: [paymentWebhookEvents.paymentAttemptId],
      references: [paymentAttempts.id],
    }),
    statusEvents: many(paymentStatusEvents),
  }),
);

export const paymentStatusEventsRelations = relations(
  paymentStatusEvents,
  ({ one }) => ({
    attempt: one(paymentAttempts, {
      fields: [paymentStatusEvents.paymentAttemptId],
      references: [paymentAttempts.id],
    }),
    webhookEvent: one(paymentWebhookEvents, {
      fields: [paymentStatusEvents.webhookEventId],
      references: [paymentWebhookEvents.id],
    }),
    transactionalEmail: one(transactionalEmailOutbox),
  }),
);

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
  product: one(products, {
    fields: [orderItems.productId],
    references: [products.id],
  }),
  variation: one(productVariations, {
    fields: [orderItems.variationId],
    references: [productVariations.id],
  }),
  artist: one(artists, {
    fields: [orderItems.artistId],
    references: [artists.id],
  }),
  pricingScenario: one(productPricingScenarios, {
    fields: [orderItems.pricingScenarioId],
    references: [productPricingScenarios.id],
  }),
}));

export const stockReservationsRelations = relations(
  stockReservations,
  ({ one }) => ({
    order: one(orders, {
      fields: [stockReservations.orderId],
      references: [orders.id],
    }),
    item: one(orderItems, {
      fields: [stockReservations.orderItemId],
      references: [orderItems.id],
    }),
    variation: one(productVariations, {
      fields: [stockReservations.variationId],
      references: [productVariations.id],
    }),
  }),
);

export const orderStatusHistoryRelations = relations(
  orderStatusHistory,
  ({ one }) => ({
    order: one(orders, {
      fields: [orderStatusHistory.orderId],
      references: [orders.id],
    }),
    transactionalEmail: one(transactionalEmailOutbox),
  }),
);

export const transactionalEmailOutboxRelations = relations(
  transactionalEmailOutbox,
  ({ one, many }) => ({
    order: one(orders, {
      fields: [transactionalEmailOutbox.orderId],
      references: [orders.id],
    }),
    customer: one(user, {
      fields: [transactionalEmailOutbox.customerUserId],
      references: [user.id],
    }),
    orderStatusHistory: one(orderStatusHistory, {
      fields: [transactionalEmailOutbox.orderStatusHistoryId],
      references: [orderStatusHistory.id],
    }),
    paymentStatusEvent: one(paymentStatusEvents, {
      fields: [transactionalEmailOutbox.paymentStatusEventId],
      references: [paymentStatusEvents.id],
    }),
    attempts: many(transactionalEmailAttempts),
  }),
);

export const transactionalEmailAttemptsRelations = relations(
  transactionalEmailAttempts,
  ({ one }) => ({
    outbox: one(transactionalEmailOutbox, {
      fields: [transactionalEmailAttempts.outboxId],
      references: [transactionalEmailOutbox.id],
    }),
  }),
);

export const orderIdempotencyKeysRelations = relations(
  orderIdempotencyKeys,
  ({ one }) => ({
    customer: one(user, {
      fields: [orderIdempotencyKeys.customerUserId],
      references: [user.id],
    }),
    order: one(orders, {
      fields: [orderIdempotencyKeys.orderId],
      references: [orders.id],
    }),
  }),
);

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const customerAddressesRelations = relations(
  customerAddresses,
  ({ one }) => ({
    user: one(user, {
      fields: [customerAddresses.userId],
      references: [user.id],
    }),
  }),
);

export const categoriesRelations = relations(categories, ({ many, one }) => ({
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
    relationName: "categoryHierarchy",
  }),
  children: many(categories, { relationName: "categoryHierarchy" }),
  products: many(productCategories),
}));

export const productsRelations = relations(products, ({ many, one }) => ({
  artist: one(artists, {
    fields: [products.artistId],
    references: [artists.id],
  }),
  categories: many(productCategories),
  variations: many(productVariations),
  images: many(productImages),
  shippingProfile: one(shippingProfiles),
}));

export const productCategoriesRelations = relations(
  productCategories,
  ({ one }) => ({
    product: one(products, {
      fields: [productCategories.productId],
      references: [products.id],
    }),
    category: one(categories, {
      fields: [productCategories.categoryId],
      references: [categories.id],
    }),
  }),
);

export const productVariationsRelations = relations(
  productVariations,
  ({ one }) => ({
    product: one(products, {
      fields: [productVariations.productId],
      references: [products.id],
    }),
    shippingProfile: one(shippingProfiles),
  }),
);

export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, {
    fields: [productImages.productId],
    references: [products.id],
  }),
  mediaLink: one(productMediaLinks),
}));

export const mediaAssetsRelations = relations(mediaAssets, ({ many, one }) => ({
  product: one(products, {
    fields: [mediaAssets.productId],
    references: [products.id],
  }),
  artist: one(artists, {
    fields: [mediaAssets.artistId],
    references: [artists.id],
  }),
  createdBy: one(user, {
    fields: [mediaAssets.createdByUserId],
    references: [user.id],
  }),
  variants: many(mediaVariants),
  productLink: one(productMediaLinks),
  artistLinks: many(artistImages),
}));

export const mediaVariantsRelations = relations(mediaVariants, ({ one }) => ({
  asset: one(mediaAssets, {
    fields: [mediaVariants.mediaAssetId],
    references: [mediaAssets.id],
  }),
}));

export const productMediaLinksRelations = relations(
  productMediaLinks,
  ({ one }) => ({
    image: one(productImages, {
      fields: [productMediaLinks.productImageId],
      references: [productImages.id],
    }),
    asset: one(mediaAssets, {
      fields: [productMediaLinks.mediaAssetId],
      references: [mediaAssets.id],
    }),
  }),
);

export const artistImagesRelations = relations(artistImages, ({ one }) => ({
  artist: one(artists, {
    fields: [artistImages.artistId],
    references: [artists.id],
  }),
  asset: one(mediaAssets, {
    fields: [artistImages.mediaAssetId],
    references: [mediaAssets.id],
  }),
}));

export const shippingProfilesRelations = relations(
  shippingProfiles,
  ({ one }) => ({
    product: one(products, {
      fields: [shippingProfiles.productId],
      references: [products.id],
    }),
    variation: one(productVariations, {
      fields: [shippingProfiles.variationId],
      references: [productVariations.id],
    }),
  }),
);

export const financialPricingPoliciesRelations = relations(
  financialPricingPolicies,
  ({ one, many }) => ({
    approvedBy: one(user, {
      fields: [financialPricingPolicies.approvedByUserId],
      references: [user.id],
    }),
    costs: many(productFinancialCosts),
  }),
);

export const financialChargeRulesRelations = relations(
  financialChargeRules,
  ({ one }) => ({
    approvedBy: one(user, {
      fields: [financialChargeRules.approvedByUserId],
      references: [user.id],
    }),
  }),
);

export const productFinancialCostsRelations = relations(
  productFinancialCosts,
  ({ one, many }) => ({
    product: one(products, {
      fields: [productFinancialCosts.productId],
      references: [products.id],
    }),
    variation: one(productVariations, {
      fields: [productFinancialCosts.variationId],
      references: [productVariations.id],
    }),
    policy: one(financialPricingPolicies, {
      fields: [productFinancialCosts.policyId],
      references: [financialPricingPolicies.id],
    }),
    scenarios: many(productPricingScenarios),
  }),
);

export const productPricingScenariosRelations = relations(
  productPricingScenarios,
  ({ one }) => ({
    cost: one(productFinancialCosts, {
      fields: [productPricingScenarios.costId],
      references: [productFinancialCosts.id],
    }),
    paymentFeeRule: one(financialChargeRules, {
      fields: [productPricingScenarios.paymentFeeRuleId],
      references: [financialChargeRules.id],
      relationName: "scenarioPaymentFeeRule",
    }),
    taxRule: one(financialChargeRules, {
      fields: [productPricingScenarios.taxRuleId],
      references: [financialChargeRules.id],
      relationName: "scenarioTaxRule",
    }),
  }),
);

export const financialAuditEventsRelations = relations(
  financialAuditEvents,
  ({ one }) => ({
    actor: one(user, {
      fields: [financialAuditEvents.actorUserId],
      references: [user.id],
    }),
  }),
);

export const fiscalSettingsRelations = relations(
  fiscalSettings,
  ({ one, many }) => ({
    updatedBy: one(user, {
      fields: [fiscalSettings.updatedByUserId],
      references: [user.id],
    }),
    documents: many(fiscalDocuments),
  }),
);

export const productFiscalProfilesRelations = relations(
  productFiscalProfiles,
  ({ one }) => ({
    product: one(products, {
      fields: [productFiscalProfiles.productId],
      references: [products.id],
    }),
    updatedBy: one(user, {
      fields: [productFiscalProfiles.updatedByUserId],
      references: [user.id],
    }),
  }),
);

export const fiscalDocumentsRelations = relations(
  fiscalDocuments,
  ({ one, many }) => ({
    order: one(orders, {
      fields: [fiscalDocuments.orderId],
      references: [orders.id],
    }),
    setting: one(fiscalSettings, {
      fields: [fiscalDocuments.fiscalSettingId],
      references: [fiscalSettings.id],
    }),
    paymentAttempt: one(paymentAttempts, {
      fields: [fiscalDocuments.paymentAttemptId],
      references: [paymentAttempts.id],
    }),
    items: many(fiscalDocumentItems),
    events: many(fiscalDocumentEvents),
  }),
);

export const fiscalDocumentItemsRelations = relations(
  fiscalDocumentItems,
  ({ one }) => ({
    document: one(fiscalDocuments, {
      fields: [fiscalDocumentItems.fiscalDocumentId],
      references: [fiscalDocuments.id],
    }),
    orderItem: one(orderItems, {
      fields: [fiscalDocumentItems.orderItemId],
      references: [orderItems.id],
    }),
    product: one(products, {
      fields: [fiscalDocumentItems.productId],
      references: [products.id],
    }),
    artist: one(artists, {
      fields: [fiscalDocumentItems.artistId],
      references: [artists.id],
    }),
  }),
);

export const fiscalDocumentEventsRelations = relations(
  fiscalDocumentEvents,
  ({ one }) => ({
    document: one(fiscalDocuments, {
      fields: [fiscalDocumentEvents.fiscalDocumentId],
      references: [fiscalDocuments.id],
    }),
    actor: one(user, {
      fields: [fiscalDocumentEvents.actorUserId],
      references: [user.id],
    }),
  }),
);
