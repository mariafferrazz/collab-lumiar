"use client";

import Link from "next/link";

import { useCommerce } from "@/components/commerce/commerce-provider";
import { CartIcon, HeartIcon } from "@/components/ui/icons";

type CommerceHeaderLinkProps = {
  kind: "cart" | "favorites";
  mobile?: boolean;
};

export function CommerceHeaderLink({
  kind,
  mobile = false,
}: CommerceHeaderLinkProps) {
  const { favoriteProductIds, itemCount } = useCommerce();
  const cart = kind === "cart";
  const count = cart ? itemCount : favoriteProductIds.length;
  const label = cart ? "Carrinho" : "Favoritos";
  const href = cart ? "/carrinho" : "/favoritos";
  const Icon = cart ? CartIcon : HeartIcon;
  if (mobile) {
    return (
      <Link
        className="relative flex flex-col items-center gap-1.5 rounded-xl p-2 text-[0.65rem] font-semibold text-ink/70 hover:bg-sand/70 hover:text-brand"
        href={href}
        aria-label={`${label}: ${count} ${count === 1 ? "item" : "itens"}`}
      >
        <Icon className="size-5" />
        {label}
        {count > 0 ? (
          <span className="absolute right-1 top-0 grid min-w-5 place-items-center rounded-full bg-brand px-1 text-[0.6rem] leading-5 text-cream">
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </Link>
    );
  }
  return (
    <Link
      className="icon-link relative"
      href={href}
      aria-label={`${label}: ${count} ${count === 1 ? "item" : "itens"}`}
    >
      <Icon className="size-[1.15rem]" />
      {count > 0 ? (
        <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-brand px-1 text-[0.6rem] leading-5 text-cream">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
