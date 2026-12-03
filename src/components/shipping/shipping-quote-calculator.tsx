"use client";

import { useEffect, useMemo, useState } from "react";

import { isDemoShowcase } from "@/lib/demo-showcase";
import { formatPrice } from "@/lib/format";
import { formatBrazilianPostalCode } from "@/lib/shipping/validation";
import type { StoredCartItem } from "@/types/commerce";
import type {
  ShippingQuoteErrorResponse,
  ShippingQuoteResponse,
} from "@/types/shipping";

type ShippingQuoteCalculatorProps = {
  items: StoredCartItem[];
  defaultPostalCode?: string;
  compact?: boolean;
  unavailableReason?: string;
};

export function ShippingQuoteCalculator(props: ShippingQuoteCalculatorProps) {
  if (isDemoShowcase) return null;
  return <LiveShippingQuoteCalculator {...props} />;
}

function LiveShippingQuoteCalculator({
  items,
  defaultPostalCode = "",
  compact = false,
  unavailableReason,
}: ShippingQuoteCalculatorProps) {
  const [postalCode, setPostalCode] = useState(() =>
    formatBrazilianPostalCode(defaultPostalCode),
  );
  const [quote, setQuote] = useState<ShippingQuoteResponse | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const itemSignature = useMemo(() => JSON.stringify(items), [items]);

  useEffect(() => {
    if (!itemSignature) return;
    setQuote(null);
    setSelectedId("");
    setMessage("");
  }, [itemSignature]);

  async function calculate() {
    if (loading || unavailableReason || items.length < 1) return;
    setLoading(true);
    setMessage("");
    setQuote(null);
    setSelectedId("");
    try {
      const response = await fetch("/api/storefront/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postalCode, items }),
      });
      const body = (await response.json()) as
        | ShippingQuoteResponse
        | ShippingQuoteErrorResponse;
      if (!response.ok || "error" in body) {
        setMessage(
          "error" in body
            ? body.error
            : "Não foi possível consultar o frete agora.",
        );
        return;
      }
      setQuote(body);
      setSelectedId(body.options[0]?.id ?? "");
      setMessage(
        body.options.length
          ? "Cotação temporária. O valor será revalidado antes de qualquer pedido futuro."
          : "Nenhuma modalidade está disponível para este CEP.",
      );
    } catch {
      setMessage("Não foi possível consultar o frete agora.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-label="Calcular frete"
      className={
        compact
          ? "mt-5 border-t border-ink/10 pt-5"
          : "mt-7 rounded-[1.2rem] border border-brand/12 bg-sand/35 p-5"
      }
    >
      <p className="text-sm font-bold text-ink">Calcular entrega</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
        <label className="sr-only" htmlFor={`shipping-postal-code-${compact}`}>
          CEP de destino
        </label>
        <input
          id={`shipping-postal-code-${compact}`}
          type="text"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={9}
          placeholder="00000-000"
          value={postalCode}
          onChange={(event) => {
            setPostalCode(formatBrazilianPostalCode(event.target.value));
            setQuote(null);
            setSelectedId("");
            setMessage("");
          }}
          className="h-11 rounded-xl border border-ink/15 bg-paper px-3 text-sm text-ink"
        />
        <button
          type="button"
          disabled={
            loading ||
            Boolean(unavailableReason) ||
            postalCode.replace(/\D/gu, "").length !== 8
          }
          onClick={calculate}
          className="button-secondary min-h-11 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Consultando…" : "Calcular"}
        </button>
      </div>
      {quote?.options.length ? (
        <fieldset className="mt-4 grid gap-2">
          <legend className="sr-only">Modalidades de entrega</legend>
          {quote.options.map((option) => (
            <label
              key={option.id}
              className="grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl border border-ink/10 bg-paper p-3 text-sm"
            >
              <input
                type="radio"
                name={`shipping-option-${compact}`}
                value={option.id}
                checked={selectedId === option.id}
                onChange={() => setSelectedId(option.id)}
              />
              <span>
                <strong className="block text-ink">{option.serviceName}</strong>
                <span className="text-xs text-ink/55">
                  {option.carrierName} · até {option.deliveryTimeInDays}{" "}
                  {option.deliveryTimeInDays === 1 ? "dia útil" : "dias úteis"}
                  {option.packageCount > 1
                    ? ` · ${option.packageCount} volumes`
                    : ""}
                </span>
              </span>
              <strong className="text-brand">
                {formatPrice(option.priceInCents)}
              </strong>
            </label>
          ))}
        </fieldset>
      ) : null}
      <p
        className="mt-3 min-h-5 text-xs leading-5 text-ink/60"
        aria-live="polite"
      >
        {unavailableReason ?? message}
      </p>
    </section>
  );
}
