"use server";

import { redirect } from "next/navigation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { database } from "@/lib/server/database";
import {
  canRequestTikTokReconciliation,
  configuredAdminTikTokTarget,
  isRequestableReconciliation,
  requestTikTokAdminReconciliation,
  retryTikTokAdminOrder,
} from "@/lib/server/tiktok-shop/admin-dashboard";
import { getTikTokShopAuthorization } from "@/lib/server/tiktok-shop/authorization-runtime";
import {
  isTikTokOrderImportEnabled,
  isTikTokShopAuthorizationEnabled,
  TIKTOK_SHOP_ADMIN_PATH,
} from "@/lib/server/tiktok-shop/authorization-settings";

export async function requestTikTokReconciliation(form: FormData) {
  await requireAdminSession();
  const resource = form.get("resource");
  const target = configuredAdminTikTokTarget();
  let outcome = "unavailable";
  if (
    target &&
    isRequestableReconciliation(resource) &&
    canRequestTikTokReconciliation(resource)
  ) {
    outcome = await requestTikTokAdminReconciliation(
      database,
      target,
      resource,
    ).catch(() => "unavailable");
  }
  redirect(`${TIKTOK_SHOP_ADMIN_PATH}?reconciliacao=${outcome}#sincronizacao`);
}

export async function retryTikTokOrderImport(form: FormData) {
  await requireAdminSession();
  const orderId = form.get("orderId");
  const target = configuredAdminTikTokTarget();
  let queued = false;
  if (
    target &&
    isTikTokShopAuthorizationEnabled() &&
    isTikTokOrderImportEnabled() &&
    typeof orderId === "string" &&
    /^[0-9]{1,160}$/.test(orderId)
  ) {
    queued = await retryTikTokAdminOrder(database, target, orderId).catch(
      () => false,
    );
  }
  redirect(
    `/admin/pedidos?canal=tiktok_shop&reimportacao=${queued ? "queued" : "unavailable"}`,
  );
}

export async function connectTikTokShop() {
  const admin = await requireAdminSession();
  let location = `${TIKTOK_SHOP_ADMIN_PATH}?resultado=disabled`;
  if (isTikTokShopAuthorizationEnabled()) {
    try {
      location = (await getTikTokShopAuthorization().start(admin.session.id))
        .href;
    } catch {
      location = `${TIKTOK_SHOP_ADMIN_PATH}?resultado=unavailable`;
    }
  }
  redirect(location);
}

export async function checkTikTokShopStatus() {
  await requireAdminSession();
  let outcome: string = "disabled";
  if (isTikTokShopAuthorizationEnabled()) {
    try {
      outcome = await getTikTokShopAuthorization().check();
    } catch {
      outcome = "unavailable";
    }
  }
  redirect(`${TIKTOK_SHOP_ADMIN_PATH}?resultado=${outcome}`);
}
