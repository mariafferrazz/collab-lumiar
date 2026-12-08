"use server";

import { redirect } from "next/navigation";
import { isOrderId } from "@/lib/orders/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { financialService } from "@/lib/server/financial/service";
import {
  isTikTokFinancialId,
  TikTokFinanceError,
} from "@/lib/server/tiktok-shop/finance-api";

const url = "/admin/financeiro";

export async function syncTikTokStatementsAction(form: FormData) {
  const { user } = await requireAdminSession();
  const start = form.get("start");
  const end = form.get("end");
  const notice = new URLSearchParams({ canal: "tiktok_shop" });
  try {
    const counts = await financialService.syncTikTokStatements({
      start,
      end,
      actorId: user.id,
    });
    notice.set(
      "tiktokSync",
      [counts.imported, counts.unchanged, counts.review, counts.failed].join(
        ",",
      ),
    );
    if (typeof start === "string" && typeof end === "string") {
      notice.set("from", start);
      notice.set("to", end);
    }
  } catch (error) {
    notice.set(
      "tiktokNotice",
      error instanceof TikTokFinanceError ? error.code : "FINANCE_UNAVAILABLE",
    );
  }
  redirect(`${url}?${notice}#tiktok-financeiro`);
}

export async function reconcileTikTokOrderAction(form: FormData) {
  const { user } = await requireAdminSession();
  const orderId = form.get("orderId");
  if (typeof orderId !== "string" || !isOrderId(orderId)) redirect(url);
  const query = new URLSearchParams({
    canal: "tiktok_shop",
    pedidoTikTok: orderId,
  });
  const statementId = form.get("statementId");
  if (isTikTokFinancialId(statementId)) query.set("extratoTikTok", statementId);
  try {
    await financialService.reconcileTikTokOrder({
      orderId,
      actorId: user.id,
      evidenceHash: form.get("evidenceHash"),
      additionalTax: form.get("additionalTax"),
      outsideExpenses: form.get("outsideExpenses"),
      fiscalReference: form.get("fiscalReference"),
      confirmed: form.get("confirmed") === "on",
    });
    query.set("tiktokNotice", "REVIEW_SAVED");
  } catch (error) {
    query.set(
      "tiktokNotice",
      error instanceof TikTokFinanceError ? error.code : "FINANCE_UNAVAILABLE",
    );
  }
  redirect(`${url}?${query}#tiktok-conciliacao`);
}
