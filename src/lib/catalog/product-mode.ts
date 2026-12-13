export const PRODUCT_MODE_KEY = "__collabProductMode";

export type SimpleProductMode = {
  kind: "simple";
  previousOptions?: { activeIds: string[]; defaultId: string | null };
};

export function readSimpleProductMode(
  characteristics: Record<string, unknown>,
) {
  const mode = characteristics[PRODUCT_MODE_KEY] as
    | SimpleProductMode
    | undefined;
  return mode?.kind === "simple" ? mode : undefined;
}

export function productAttributes(characteristics: Record<string, unknown>) {
  const { [PRODUCT_MODE_KEY]: _mode, ...attributes } = characteristics;
  return attributes;
}

export function productOptionsSnapshot(
  variations: { id: string; isActive: boolean; isDefault: boolean }[],
) {
  return JSON.stringify(
    variations
      .map(({ id, isActive, isDefault }) => [id, isActive, isDefault])
      .sort(),
  );
}
