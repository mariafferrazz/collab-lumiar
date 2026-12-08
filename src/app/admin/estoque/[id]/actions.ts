"use server";

import { redirect } from "next/navigation";
import { isUuid } from "@/lib/admin/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { database } from "@/lib/server/database";
import {
  applyStockChannelCommand,
  StockChannelError,
} from "@/lib/server/multichannel-stock";
import {
  isTikTokShopAuthorizationEnabled,
  readTikTokShopTarget,
} from "@/lib/server/tiktok-shop/authorization-settings";

function text(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

export async function submitStockChannel(form: FormData) {
  const { user } = await requireAdminSession();
  const variationId = text(form, "variationId");
  if (!isUuid(variationId)) redirect("/admin/estoque");
  const base = { id: text(form, "commandId"), variationId };
  const intent = text(form, "intent");
  const allocationId = text(form, "allocationId");
  let message: string;
  try {
    if (!isUuid(base.id))
      throw new StockChannelError("Atualize a página antes de enviar.");
    if ((intent === "drain" || intent === "settle") && !isUuid(allocationId)) {
      throw new StockChannelError("Atualize a página antes de continuar.");
    }
    switch (intent) {
      case "policy":
        await applyStockChannelCommand(database, user.id, {
          ...base,
          kind: "policy",
          exclusive: text(form, "exclusive") === "site" ? "site" : "shared",
        });
        message = "Exclusividade atualizada.";
        break;
      case "allocate":
        if (!isTikTokShopAuthorizationEnabled())
          throw new StockChannelError(
            "Conecte a loja TikTok Shop antes de alocar.",
          );
        await applyStockChannelCommand(
          database,
          user.id,
          {
            ...base,
            kind: "allocate",
            quantity: Number(text(form, "quantity")),
            warehouseId: text(form, "warehouseId"),
            exclusive: form.has("single"),
          },
          readTikTokShopTarget(),
        );
        message = "Unidades separadas do site para sincronização no TikTok.";
        break;
      case "drain":
        await applyStockChannelCommand(database, user.id, {
          ...base,
          kind: "drain",
          allocationId,
        });
        message = "Foi solicitado zerar o saldo disponível no TikTok.";
        break;
      case "settle":
        if (!/^\d+$/.test(text(form, "sold")))
          throw new StockChannelError(
            "Informe as unidades vendidas, inclusive quando forem zero.",
          );
        await applyStockChannelCommand(database, user.id, {
          ...base,
          kind: "settle",
          allocationId,
          sold: Number(text(form, "sold")),
          evidence: text(form, "evidence"),
        });
        message = "Conferência registrada e alocação encerrada.";
        break;
      default:
        throw new StockChannelError("Selecione uma ação do estoque.");
    }
  } catch (error) {
    message =
      error instanceof StockChannelError
        ? error.message
        : "Não foi possível alterar o saldo. Revise a exclusividade e a disponibilidade do SKU.";
  }
  redirect(
    `/admin/estoque/${variationId}?mensagem=${encodeURIComponent(message)}`,
  );
}
