"use server";

import { redirect } from "next/navigation";
import { isOrderId } from "@/lib/orders/validation";
import { requireAdminSession } from "@/lib/server/auth-session";
import { database } from "@/lib/server/database";
import { quoteKnownMelhorEnvioPackage } from "@/lib/server/shipping";
import { getTikTokShopAccess } from "@/lib/server/tiktok-shop/access";
import {
  dispatchTikTokPackage,
  reconcileTikTokDispatch,
} from "@/lib/server/tiktok-shop/dispatch";
import {
  configuredMelhorEnvioTikTokApproval,
  configuredTikTokLogisticsConfirmation,
  isMarketplacePackageId,
  quoteTikTokSellerPackage,
  readTikTokShippingLabel,
  TikTokFulfillmentError,
} from "@/lib/server/tiktok-shop/fulfillment";

const errors: Record<string, string> = {
  PACKAGE_UNAVAILABLE: "O pacote não está disponível para esta operação.",
  LABEL_NOT_READY:
    "A etiqueta ainda não está pronta. Confira o despacho no Seller Center.",
  MELHOR_ENVIO_NOT_AUTHORIZED:
    "A autorização ou a transportadora aprovada para este pacote não foi confirmada.",
  MELHOR_ENVIO_PACKAGE_INCOMPATIBLE:
    "O serviço aprovado não está disponível para este pacote.",
  SHIPPING_MODE_MISMATCH:
    "Confira a modalidade deste pedido na Central do Vendedor.",
  PACKAGE_NOT_DISPATCHABLE:
    "Confira na Central do Vendedor o estado do pacote e a exigência de nota fiscal.",
  HANDOVER_UNAVAILABLE:
    "A opção de entrega ou coleta deixou de estar disponível. Consulte as opções do pacote novamente.",
  CARRIER_OR_TRACKING_INVALID:
    "Selecione uma transportadora autorizada e informe o código fornecido por ela.",
};

export async function submitTikTokLogistics(form: FormData) {
  const { user } = await requireAdminSession();
  const orderId = form.get("orderId");
  if (typeof orderId !== "string" || !isOrderId(orderId))
    redirect("/admin/pedidos");
  const path = `/admin/pedidos/${orderId}`;
  const confirmation = configuredTikTokLogisticsConfirmation();
  if (!confirmation) redirect(`${path}#logistica`);
  const packageId = form.get("packageId");
  const action = form.get("intent");
  let label: string | undefined;
  let notice = "Confira a logística do pedido na Central do Vendedor.";
  try {
    if (!isMarketplacePackageId(packageId))
      throw new TikTokFulfillmentError("PACKAGE_UNAVAILABLE");
    if (action === "label") {
      label = await readTikTokShippingLabel(
        database,
        getTikTokShopAccess,
        orderId,
        packageId,
        confirmation,
      );
    } else if (action === "quote") {
      const option = await quoteTikTokSellerPackage(
        database,
        getTikTokShopAccess,
        orderId,
        packageId,
        configuredMelhorEnvioTikTokApproval(),
        quoteKnownMelhorEnvioPackage,
        confirmation,
      );
      const price = new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
      }).format(option.priceInCents / 100);
      notice = `Cotação do pacote ${packageId} · ${option.carrierName.slice(0, 60)} · ${option.serviceName.slice(0, 60)} · ${price} · ${option.deliveryTimeInDays} dia(s)`;
    } else if (action === "dispatch" || action === "reconcile") {
      const context = [
        database,
        getTikTokShopAccess,
        orderId,
        packageId,
        confirmation,
      ] as const;
      const status =
        action === "dispatch"
          ? await dispatchTikTokPackage(...context, {
              actorUserId: user.id,
              handover: form.get("handover"),
              carrierId: form.get("carrierId"),
              tracking: form.get("tracking"),
            })
          : await reconcileTikTokDispatch(...context);
      notice =
        status === "accepted"
          ? "O TikTok confirmou o despacho do pacote."
          : "Aguardando confirmação do TikTok. Confira o pacote na Central do Vendedor antes de agir.";
    }
  } catch (error) {
    if (error instanceof TikTokFulfillmentError && errors[error.code])
      notice = errors[error.code];
  }
  if (label) redirect(label);
  redirect(`${path}?logistica=${encodeURIComponent(notice)}#logistica`);
}
