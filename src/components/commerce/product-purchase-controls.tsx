"use client";

import { useMemo, useRef, useState } from "react";
import { useCommerce } from "@/components/commerce/commerce-provider";
import { FavoriteButton } from "@/components/commerce/product-commerce-actions";
import { useProductVariationSelection } from "@/components/product/product-variation-selection";
import { ShippingQuoteCalculator } from "@/components/shipping/shipping-quote-calculator";
import { formatPrice } from "@/lib/format";
import type { PublicProductVariation } from "@/types/public-catalog";

type ProductPurchaseControlsProps = {
  productId: string;
  productName: string;
  variations: PublicProductVariation[];
  storefrontOnly?: boolean;
  simpleProduct?: boolean;
};

export function ProductPurchaseControls({
  productId,
  productName,
  variations,
  storefrontOnly = false,
  simpleProduct = false,
}: ProductPurchaseControlsProps) {
  const defaultVariation =
    variations.find((variation) => variation.isDefault) ?? variations[0];
  const { id: variationId, select: setVariationId } =
    useProductVariationSelection();
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const { addItem, hydrated, storageError } = useCommerce();
  const variation = useMemo(
    () => variations.find(({ id }) => id === variationId) ?? null,
    [variationId, variations],
  );
  const unitPrice = variation?.priceInCents ?? null;
  const available = variation?.availableQuantity ?? 0;
  const canAdd =
    !storefrontOnly &&
    hydrated &&
    Boolean(variation) &&
    available > 0 &&
    unitPrice !== null &&
    quantity >= 1 &&
    quantity <= available;

  const add = () => {
    if (!canAdd || !variation || busy.current) return;
    busy.current = true;
    const saved = addItem({ productId, variationId: variation.id, quantity });
    setMessage(
      saved
        ? `${quantity} ${quantity === 1 ? "unidade adicionada" : "unidades adicionadas"} ao carrinho.`
        : "Não foi possível salvar o item neste navegador.",
    );
    window.setTimeout(() => {
      busy.current = false;
    }, 250);
  };

  const optionName = defaultVariation?.optionName;
  const variationLabel =
    optionName && variations.every((option) => option.optionName === optionName)
      ? optionName
      : "Variação";
  const variationSelect = !simpleProduct && (
    <label className="grid gap-2 text-sm font-bold text-ink">
      {variationLabel}
      <select
        value={variationId}
        onChange={(event) => {
          setVariationId(event.target.value);
          setQuantity(1);
          setMessage("");
        }}
        disabled={!variations.length}
        className="h-12 rounded-xl border border-ink/15 bg-paper px-3 font-normal text-ink disabled:cursor-not-allowed disabled:opacity-60"
      >
        {variations.length ? (
          variations.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
              {storefrontOnly ? "" : ` · ${option.availableQuantity} un.`}
            </option>
          ))
        ) : (
          <option>Nenhuma variação disponível</option>
        )}
      </select>
    </label>
  );

  if (storefrontOnly) {
    return <div className="mt-6">{variationSelect}</div>;
  }

  return (
    <div id="comprar" className="mt-8 scroll-mt-28">
      <div className="grid gap-5 border-y border-ink/15 py-7 sm:grid-cols-2">
        {variationSelect}
        <label className="grid gap-2 text-sm font-bold text-ink">
          Quantidade
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={Math.max(available, 1)}
            value={quantity}
            onChange={(event) => {
              const next = Number.parseInt(event.target.value, 10);
              setQuantity(Number.isFinite(next) ? Math.max(next, 1) : 1);
              setMessage("");
            }}
            disabled={!variation || available < 1 || unitPrice === null}
            className="h-12 rounded-xl border border-ink/15 bg-paper px-3 font-normal text-ink disabled:cursor-not-allowed disabled:opacity-60"
          />
        </label>
      </div>

      <p className="mt-3 min-h-5 text-sm text-ink/60">
        {!variation
          ? simpleProduct
            ? "Produto indisponível."
            : "Selecione uma variação válida."
          : available < 1
            ? simpleProduct
              ? "Produto esgotado."
              : "Esta variação está esgotada."
            : unitPrice === null
              ? "O preço ainda não foi aprovado."
              : `${formatPrice(unitPrice)} por unidade · ${available} disponíveis`}
      </p>

      <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]">
        <button
          type="button"
          disabled={!canAdd}
          onClick={add}
          className="button-primary disabled:cursor-not-allowed disabled:opacity-55"
        >
          {available > 0 ? "Adicionar ao carrinho" : "Produto indisponível"}
        </button>
        <FavoriteButton
          productId={productId}
          productName={productName}
          withText
          className="button-secondary disabled:cursor-wait disabled:opacity-50"
        />
      </div>
      <p
        className="mt-3 min-h-5 text-sm font-semibold text-brand"
        aria-live="polite"
      >
        {storageError ?? message}
      </p>
      {variation && available > 0 && unitPrice !== null ? (
        <ShippingQuoteCalculator
          items={[{ productId, variationId: variation.id, quantity }]}
        />
      ) : null}
    </div>
  );
}
