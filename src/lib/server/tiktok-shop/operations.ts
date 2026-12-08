import "server-only";

// Endpoints and versions confirmed in docs/progresso-tiktok-shop.md.
export const operations = {
  getAuthorizedShops: ["GET", "/authorization/202309/shops", "read"],
  getCategories: ["GET", "/product/202309/categories", "read"],
  getCategoryAttributes: [
    "GET",
    "/product/202309/categories/{category_id}/attributes",
    "read",
  ],
  getCategoryRules: [
    "GET",
    "/product/202309/categories/{category_id}/rules",
    "read",
  ],
  uploadProductImage: ["POST", "/product/202309/images/upload", "write"],
  createProduct: ["POST", "/product/202309/products", "write"],
  checkProductListing: [
    "POST",
    "/product/202309/products/listing_check",
    "read",
  ],
  editProduct: ["PUT", "/product/202509/products/{product_id}", "write"],
  getProduct: ["GET", "/product/202309/products/{product_id}", "read"],
  searchProducts: ["POST", "/product/202502/products/search", "read"],
  updatePrice: [
    "POST",
    "/product/202309/products/{product_id}/prices/update",
    "write",
  ],
  searchInventory: ["POST", "/product/202309/inventory/search", "read"],
  updateInventory: [
    "POST",
    "/product/202309/products/{product_id}/inventory/update",
    "write",
  ],
  searchOrders: ["POST", "/order/202309/orders/search", "read"],
  getOrders: ["GET", "/order/202507/orders", "read"],
  searchCancellations: [
    "POST",
    "/return_refund/202602/cancellations/search",
    "read",
  ],
  searchReturns: ["POST", "/return_refund/202602/returns/search", "read"],
  getShopWebhooks: ["GET", "/event/202309/webhooks", "read"],
  updateShopWebhook: ["PUT", "/event/202309/webhooks", "write"],
  deleteShopWebhook: ["DELETE", "/event/202309/webhooks", "write"],
  getWarehouses: ["GET", "/logistics/202309/warehouses", "read"],
  shipPackage: [
    "POST",
    "/fulfillment/202309/packages/{package_id}/ship",
    "write",
  ],
  getShippingDocuments: [
    "GET",
    "/fulfillment/202309/packages/{package_id}/shipping_documents",
    "read",
  ],
  getPackageDetail: [
    "GET",
    "/fulfillment/202309/packages/{package_id}",
    "read",
  ],
  getPackageHandoverTimeSlots: [
    "GET",
    "/fulfillment/202309/packages/{package_id}/handover_time_slots",
    "read",
  ],
  getShippingProviders: [
    "GET",
    "/logistics/202309/delivery_options/{delivery_option_id}/shipping_providers",
    "read",
  ],
  getOrderTracking: [
    "GET",
    "/fulfillment/202309/orders/{order_id}/tracking",
    "read",
  ],
  uploadInvoice: ["POST", "/fulfillment/202502/invoice/upload", "write"],
  getStatements: ["GET", "/finance/202309/statements", "read"],
  getTransactionsByStatement: [
    "GET",
    "/finance/202501/statements/{statement_id}/statement_transactions",
    "read",
  ],
  getTransactionsByOrder: [
    "GET",
    "/finance/202501/orders/{order_id}/statement_transactions",
    "read",
  ],
  getUnsettledTransactions: ["GET", "/finance/202507/orders/unsettled", "read"],
} as const;

export type TikTokShopOperation = keyof typeof operations;
export type TikTokShopReadOperation = {
  [Operation in TikTokShopOperation]: (typeof operations)[Operation][2] extends "read"
    ? Operation
    : never;
}[TikTokShopOperation];
