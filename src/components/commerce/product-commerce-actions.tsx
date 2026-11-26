"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { useCommerce } from "@/components/commerce/commerce-provider";
import { CartIcon, HeartIcon } from "@/components/ui/icons";

export function FavoriteButton({
  productId,
  productName,
  className,
  withText = false,
}: {
  productId: string;
  productName: string;
  className: string;
  withText?: boolean;
}) {
  const { hydrated, isFavorite, toggleFavorite } = useCommerce();
  const active = hydrated && isFavorite(productId);
  return (
    <button
      type="button"
      disabled={!hydrated}
      onClick={() => toggleFavorite(productId)}
      className={className}
      aria-pressed={active}
      aria-label={`${active ? "Remover" : "Adicionar"} ${productName} ${
        active ? "dos" : "aos"
      } favoritos`}
      title={active ? "Remover dos favoritos" : "Adicionar aos favoritos"}
    >
      <HeartIcon className={`size-[1.1rem] ${active ? "fill-current" : ""}`} />
      {withText ? (active ? "Salvo" : "Salvar") : null}
    </button>
  );
}

export function ProductCardCartButton({
  productId,
  productName,
  productSlug,
  defaultVariation,
}: {
  productId: string;
  productName: string;
  productSlug: string;
  defaultVariation: { id: string; availableQuantity: number } | null;
}) {
  const { addItem, hydrated } = useCommerce();
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  if (!defaultVariation || defaultVariation.availableQuantity < 1) {
    return (
      <Link
        href={`/produtos/${productSlug}#comprar`}
        className="grid size-10 shrink-0 place-items-center rounded-full border border-brand/20 text-brand hover:bg-brand hover:text-cream"
        aria-label={`Ver variações disponíveis de ${productName}`}
        title="Ver variações"
      >
        <CartIcon className="size-[1.05rem]" />
      </Link>
    );
  }
  const add = () => {
    if (busy.current) return;
    busy.current = true;
    const saved = addItem({
      productId,
      variationId: defaultVariation.id,
      quantity: 1,
    });
    setMessage(
      saved
        ? `${productName} foi adicionado ao carrinho.`
        : "Não foi possível salvar o item.",
    );
    window.setTimeout(() => {
      busy.current = false;
    }, 250);
  };
  return (
    <>
      <button
        type="button"
        disabled={!hydrated}
        onClick={add}
        className="grid size-10 shrink-0 place-items-center rounded-full border border-brand/20 text-brand hover:bg-brand hover:text-cream disabled:cursor-wait disabled:opacity-50"
        aria-label={`Adicionar ${productName} ao carrinho`}
        title="Adicionar ao carrinho"
      >
        <CartIcon className="size-[1.05rem]" />
      </button>
      <span className="sr-only" aria-live="polite">
        {message}
      </span>
    </>
  );
}
