"use server";

import { redirect } from "next/navigation";
import { isUuid } from "@/lib/admin/validation";
import { isOrderId } from "@/lib/orders/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { database } from "@/lib/server/database";
import { getTikTokShopAccess } from "@/lib/server/tiktok-shop/access";
import {
  inspectTikTokAfterSaleItem,
  refreshTikTokAfterSales,
} from "@/lib/server/tiktok-shop/after-sales";
import { TikTokAfterSaleError } from "@/lib/server/tiktok-shop/after-sales-api";
import {
  isTikTokAfterSalesEnabled,
  isTikTokShopAuthorizationEnabled,
} from "@/lib/server/tiktok-shop/authorization-settings";

function value(form: FormData, key: string) {
  const field = form.get(key);
  return typeof field === "string" ? field.trim() : "";
}

const errors: Record<string, string> = {
  INVALID_AFTER_SALE_EVIDENCE:
    "Informe uma referência da vistoria com 5 a 200 caracteres.",
  AFTER_SALE_ALREADY_INSPECTED: "Este item já tem uma vistoria registrada.",
  AFTER_SALE_ALLOCATION_UNAVAILABLE:
    "Confira a alocação TikTok e aguarde a sincronização do estoque.",
  AFTER_SALE_RESERVATION_UNAVAILABLE:
    "A reserva deste item ainda não está disponível para vistoria.",
  AFTER_SALE_INSPECTION_UNAVAILABLE:
    "Atualize o caso no TikTok antes de registrar a vistoria.",
};

export async function submitTikTokAfterSales(form: FormData) {
  const { user } = await requireAdminSession();
  const orderId = value(form, "orderId");
  if (!isOrderId(orderId)) redirect("/admin/pedidos");
  const path = `/admin/pedidos/${orderId}`;
  if (!isTikTokShopAuthorizationEnabled() || !isTikTokAfterSalesEnabled())
    redirect(path);
  let message: string;
  try {
    if (value(form, "intent") === "refresh") {
      await refreshTikTokAfterSales(
        database,
        await getTikTokShopAccess(),
        orderId,
      );
      message = "Pós-venda consultado no TikTok Shop.";
    } else {
      const afterSaleId = value(form, "afterSaleId");
      const itemId = value(form, "itemId");
      const condition = value(form, "condition");
      if (
        !isUuid(afterSaleId) ||
        !isUuid(itemId) ||
        (condition !== "sellable" && condition !== "unfit")
      ) {
        throw new TikTokAfterSaleError("AFTER_SALE_INSPECTION_UNAVAILABLE");
      }
      const result = await inspectTikTokAfterSaleItem(database, {
        orderId,
        afterSaleId,
        itemId,
        actorId: user.id,
        sellable: condition === "sellable",
        evidence: value(form, "evidence"),
      });
      message =
        result === "duplicate"
          ? "A vistoria já estava registrada."
          : "Vistoria registrada.";
    }
  } catch (error) {
    message =
      error instanceof TikTokAfterSaleError && errors[error.code]
        ? errors[error.code]
        : "Confira o caso no Seller Center e o estado do estoque antes de tentar novamente.";
  }
  redirect(`${path}?posVenda=${encodeURIComponent(message)}#pos-venda`);
}
