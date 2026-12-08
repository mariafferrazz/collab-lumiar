"use server";

import { redirect } from "next/navigation";
import type { TikTokAttributeSelections } from "@/db/schema/tiktok-shop-catalog";
import { requireAdminSession } from "@/lib/server/auth-session";
import {
  localId,
  type TikTokAttribute,
  TikTokCatalogError,
} from "@/lib/server/tiktok-shop/catalog-model";
import { getTikTokCatalog } from "@/lib/server/tiktok-shop/catalog-runtime";

function text(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function readAttributes(
  form: FormData,
  group: string,
  attributes: TikTokAttribute[],
): TikTokAttributeSelections {
  const entries = attributes.map((attribute): [string, string[]] => {
    const choices = form
      .getAll(`${group}:choice:${attribute.id}`)
      .filter(
        (item): item is string =>
          typeof item === "string" && /^\d{1,160}$/.test(item),
      )
      .map((item) => `id:${item}`);
    const custom = text(form, `${group}:custom:${attribute.id}`);
    if (custom.length > 2_000)
      throw new TikTokCatalogError(
        "O valor personalizado excede o limite de caracteres.",
      );
    if (attribute.custom && custom) choices.push(`text:${custom}`);
    return [attribute.id, [...new Set(choices)].sort()];
  });
  return Object.fromEntries(entries.filter(([, selected]) => selected.length));
}

function priceInCents(value: string) {
  if (!value) return null;
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(value)) {
    throw new TikTokCatalogError(
      "Use um preço em reais com até duas casas decimais.",
    );
  }
  const [whole, fraction = ""] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export async function submitTikTokCatalog(form: FormData) {
  await requireAdminSession();
  const productId = text(form, "productId");
  if (!localId(productId)) redirect("/admin/produtos");
  const intent = text(form, "intent");
  let message: string;
  try {
    const catalog = await getTikTokCatalog();
    switch (intent) {
      case "save":
        await catalog.save(productId, text(form, "categoryId"), (context) => ({
          revision: Number(text(form, "revision")),
          settings: {
            warehouseId: text(form, "warehouseId"),
            productAttributes: readAttributes(
              form,
              "product",
              context.attributes.filter((item) => item.kind === "product"),
            ),
            variations: context.source.variations.map(({ id }) => ({
              variationId: id,
              priceInCents: priceInCents(text(form, `price:${id}`)),
              attributes: readAttributes(
                form,
                `sku:${id}`,
                context.attributes.filter((item) => item.kind === "sales"),
              ),
            })),
          },
        }));
        message = "Rascunho salvo. Confira a prévia.";
        break;
      case "attach": {
        const explicit = Object.fromEntries(
          [...form.entries()].flatMap(([key, value]) =>
            key.startsWith("remote:") && typeof value === "string" && value
              ? [[key.slice(7), value]]
              : [],
          ),
        );
        await catalog.attach(
          productId,
          text(form, "externalProductId"),
          explicit,
        );
        message = "Anúncio e SKUs vinculados.";
        break;
      }
      case "publish":
        message =
          (await catalog.publish(productId, text(form, "confirmation"))) ===
          "submitted"
            ? "Anúncio enviado para análise do TikTok Shop."
            : "Envio pendente de confirmação. Confira o Seller Center e vincule o anúncio pelo ID.";
        break;
      case "prices":
        await catalog.updatePrices(productId, text(form, "confirmation"));
        message = "Preços enviados ao TikTok Shop.";
        break;
      default:
        throw new TikTokCatalogError("Ação do catálogo inválida.");
    }
  } catch (error) {
    message =
      error instanceof TikTokCatalogError
        ? error.message
        : "A operação TikTok Shop falhou. Confira os escopos e o estado do anúncio.";
  }
  redirect(
    `/admin/tiktok-shop/catalogo/${productId}?mensagem=${encodeURIComponent(message.slice(0, 300))}`,
  );
}
