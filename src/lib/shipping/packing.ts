import type { ShippingQuoteOption } from "@/types/shipping";

export type ShippingProfileForQuote = {
  productId: string | null;
  variationId: string | null;
  itemWeightGrams: number;
  packageWeightGrams: number;
  packageHeightCm: number;
  packageWidthCm: number;
  packageLengthCm: number;
  shipsSeparately: boolean;
  unitsPerPackage: number;
};

export type ShippingLineForQuote = {
  productId: string;
  variationId: string;
  quantity: number;
  unitPriceInCents: number;
  profile: ShippingProfileForQuote;
};

export type MelhorEnvioVolume = {
  height: number;
  width: number;
  length: number;
  weight: number;
  insurance_value: number;
};

export type ProviderShippingOption = Omit<ShippingQuoteOption, "packageCount">;

function positiveFinite(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Perfil logístico inválido: ${field}.`);
  }
  return value;
}

export function buildShippingVolumes(
  lines: ShippingLineForQuote[],
): MelhorEnvioVolume[] {
  const volumes: MelhorEnvioVolume[] = [];
  for (const line of lines) {
    const { profile } = line;
    const capacity = profile.shipsSeparately ? 1 : profile.unitsPerPackage;
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new Error("Perfil logístico inválido: capacidade da embalagem.");
    }
    for (let remaining = line.quantity; remaining > 0; ) {
      const units = Math.min(remaining, capacity);
      remaining -= units;
      const weightGrams = positiveFinite(
        profile.packageWeightGrams,
        "peso embalado",
      );
      const insuranceInCents = line.unitPriceInCents * units;
      if (!Number.isSafeInteger(insuranceInCents) || insuranceInCents < 0) {
        throw new Error("Valor segurado fora do intervalo permitido.");
      }
      volumes.push({
        height: positiveFinite(profile.packageHeightCm, "altura"),
        width: positiveFinite(profile.packageWidthCm, "largura"),
        length: positiveFinite(profile.packageLengthCm, "comprimento"),
        weight: weightGrams / 1000,
        insurance_value: insuranceInCents / 100,
      });
    }
  }
  if (!volumes.length || volumes.length > 100) {
    throw new Error("Quantidade de volumes não suportada para cotação.");
  }
  return volumes;
}

export function aggregateShippingOptions(
  groups: Array<{
    packageCount: number;
    options: ProviderShippingOption[];
  }>,
): ShippingQuoteOption[] {
  if (!groups.length) return [];
  const byService = new Map(
    groups[0].options.map((option) => [
      option.id,
      { ...option, packageCount: groups[0].packageCount },
    ]),
  );
  for (const group of groups.slice(1)) {
    const currentIds = new Set(group.options.map(({ id }) => id));
    for (const id of byService.keys()) {
      if (!currentIds.has(id)) byService.delete(id);
    }
    for (const option of group.options) {
      const accumulated = byService.get(option.id);
      if (!accumulated) continue;
      accumulated.priceInCents += option.priceInCents;
      accumulated.deliveryTimeInDays = Math.max(
        accumulated.deliveryTimeInDays,
        option.deliveryTimeInDays,
      );
      accumulated.packageCount += group.packageCount;
    }
  }
  return [...byService.values()].sort(
    (left, right) =>
      left.priceInCents - right.priceInCents ||
      left.deliveryTimeInDays - right.deliveryTimeInDays,
  );
}
