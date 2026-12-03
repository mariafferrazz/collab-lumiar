"use client";

import Link from "next/link";
import { useState } from "react";

import { CatalogImage } from "@/components/catalog/catalog-image";
import { useCommerceValidation } from "@/components/commerce/use-commerce-validation";
import { ShippingQuoteCalculator } from "@/components/shipping/shipping-quote-calculator";
import { institutionalPages } from "@/data/institutional-navigation";
import { isDemoShowcase } from "@/lib/demo-showcase";
import { formatPrice } from "@/lib/format";

export function CartView({
  defaultPostalCode,
}: {
  defaultPostalCode?: string;
}) {
  const {
    cart,
    hydrated,
    data,
    loading,
    error,
    storageError,
    updateQuantity,
    removeItem,
    clearCart,
  } = useCommerceValidation();
  const [checkoutNotice, setCheckoutNotice] = useState("");

  if (!hydrated || (loading && !data)) {
    return <CartStatus>Atualizando preços e disponibilidade…</CartStatus>;
  }
  if (!cart.length) {
    return (
      <CartStatus>
        <span className="block font-display text-4xl text-ink">
          Seu carrinho está vazio.
        </span>
        <span className="mt-3 block text-sm text-ink/60">
          Explore a curadoria e escolha uma peça autoral.
        </span>
        <Link className="button-primary mt-6" href="/produtos">
          Conhecer produtos
        </Link>
      </CartStatus>
    );
  }
  if (error || !data) {
    return (
      <CartStatus>
        Não foi possível revalidar os itens. Nenhum total será apresentado até a
        confirmação do catálogo público.
      </CartStatus>
    );
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_22rem] lg:items-start">
      <section aria-label="Itens do carrinho" className="grid gap-4">
        {data.cart.map((line) => {
          const key = `${line.productId}:${line.variationId}`;
          if (
            !line.product ||
            !line.variation ||
            line.status === "unavailable"
          ) {
            return (
              <article
                key={key}
                className="rounded-[1.4rem] border border-error/25 bg-surface p-5"
              >
                <p className="font-bold text-error">Item indisponível</p>
                <p className="mt-2 text-sm text-ink/60">
                  {line.message ??
                    "O catálogo público não confirmou este item."}
                </p>
                <button
                  type="button"
                  onClick={() => removeItem(line.productId, line.variationId)}
                  className="mt-4 text-sm font-bold text-brand underline"
                >
                  Remover do carrinho
                </button>
              </article>
            );
          }
          return (
            <article
              key={key}
              className="grid gap-5 rounded-[1.4rem] border border-brand/10 bg-surface p-4 sm:grid-cols-[8rem_1fr]"
            >
              <Link
                href={`/produtos/${line.product.slug}`}
                className="relative aspect-[4/5] overflow-hidden rounded-xl bg-sand"
              >
                <CatalogImage
                  image={line.product.image}
                  sizes="(max-width: 640px) 40vw, 8rem"
                />
              </Link>
              <div className="flex min-w-0 flex-col justify-between gap-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.12em] text-brand">
                      {line.product.artist.name}
                    </p>
                    <h2 className="mt-1 font-display text-3xl text-ink">
                      <Link href={`/produtos/${line.product.slug}`}>
                        {line.product.name}
                      </Link>
                    </h2>
                    <p className="mt-2 text-sm text-ink/60">
                      {line.variation.label}
                    </p>
                  </div>
                  <p className="shrink-0 font-bold text-brand">
                    {formatPrice(line.subtotalInCents)}
                  </p>
                </div>
                {line.message ? (
                  <p className="rounded-lg bg-sand/60 px-3 py-2 text-xs text-brand">
                    {line.message}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center rounded-full border border-ink/15">
                    <button
                      type="button"
                      onClick={() =>
                        updateQuantity(
                          line.productId,
                          line.variationId,
                          line.quantity - 1,
                        )
                      }
                      className="grid size-10 place-items-center text-lg text-brand"
                      aria-label={`Diminuir quantidade de ${line.product.name}`}
                    >
                      −
                    </button>
                    <input
                      aria-label={`Quantidade de ${line.product.name}`}
                      className="h-10 w-12 border-x border-ink/15 bg-transparent text-center text-sm font-bold"
                      min={1}
                      max={line.variation.availableQuantity}
                      type="number"
                      inputMode="numeric"
                      value={line.quantity}
                      onChange={(event) =>
                        updateQuantity(
                          line.productId,
                          line.variationId,
                          Number.parseInt(event.target.value, 10) || 1,
                        )
                      }
                    />
                    <button
                      type="button"
                      disabled={
                        line.quantity >= line.variation.availableQuantity
                      }
                      onClick={() =>
                        updateQuantity(
                          line.productId,
                          line.variationId,
                          line.quantity + 1,
                        )
                      }
                      className="grid size-10 place-items-center text-lg text-brand disabled:opacity-35"
                      aria-label={`Aumentar quantidade de ${line.product.name}`}
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeItem(line.productId, line.variationId)}
                    className="text-sm font-bold text-brand underline"
                  >
                    Remover
                  </button>
                </div>
              </div>
            </article>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <Link className="button-secondary" href="/produtos">
            Continuar comprando
          </Link>
          <button
            type="button"
            className="text-sm font-bold text-brand underline"
            onClick={() => {
              if (window.confirm("Remover todos os itens do carrinho?")) {
                clearCart();
              }
            }}
          >
            Limpar carrinho
          </button>
        </div>
      </section>

      <aside className="rounded-[1.5rem] border border-brand/15 bg-surface p-6 lg:sticky lg:top-28">
        <p className="eyebrow">Resumo</p>
        <div className="mt-5 flex items-center justify-between border-b border-ink/10 pb-5">
          <span className="text-sm text-ink/65">
            Subtotal de {data.itemCount}{" "}
            {data.itemCount === 1 ? "item" : "itens"}
          </span>
          <strong className="text-xl text-brand">
            {formatPrice(data.subtotalInCents)}
          </strong>
        </div>
        <p className="mt-4 text-xs leading-5 text-ink/55">
          {isDemoShowcase
            ? "Subtotal simulado com os valores da vitrine."
            : "O subtotal inclui somente mercadorias revalidadas. O frete é separado das mercadorias e será confirmado novamente no checkout futuro."}
        </p>
        <ShippingQuoteCalculator
          compact
          defaultPostalCode={defaultPostalCode}
          items={data.cart
            .filter((line) => line.status === "available")
            .map(({ productId, variationId, quantity }) => ({
              productId,
              variationId,
              quantity,
            }))}
        />
        {!isDemoShowcase && (
          <button
            type="button"
            className="button-primary mt-6 w-full"
            onClick={() =>
              setCheckoutNotice(
                "O checkout ainda está em desenvolvimento. Nenhum pedido ou pagamento foi criado.",
              )
            }
          >
            Finalizar compra
          </button>
        )}
        <p className="mt-3 text-xs leading-5 text-brand" aria-live="polite">
          {storageError ?? checkoutNotice}
        </p>
        <nav
          aria-label="Informações para a compra"
          className="mt-4 border-t border-ink/10 pt-4"
        >
          <ul className="flex flex-wrap gap-x-4 gap-y-3 text-sm">
            {[
              institutionalPages.delivery,
              institutionalPages.returns,
              institutionalPages.terms,
              institutionalPages.privacy,
            ].map(({ href, label }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="font-semibold text-brand underline underline-offset-4"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
    </div>
  );
}

function CartStatus({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[1.6rem] border border-dashed border-brand/20 bg-surface p-8 text-center text-sm text-ink/60">
      {children}
    </div>
  );
}
