/**
 * Shipping weight help for product forms. Weights are per unit, in KILOGRAMS.
 * Adloggs (the delivery partner) takes at most 15 kg per order; the server
 * refuses heavier carts at checkout, so a mistyped weight (grams entered as
 * kg) is the usual cause. Same limit as the server's ADLOGGS_MAX_ORDER_WEIGHT_KG.
 */
export const DELIVERY_MAX_ORDER_WEIGHT_KG = 15;

export const SHIPPING_WEIGHT_HINT = "Packed weight of one unit in kilograms, e.g. 0.1 for 100 g or 0.5 for 500 g.";

/** A warning when the typed weight is over the delivery limit (likely grams typed as kg); otherwise null. */
export function shippingWeightWarning(value: string | number | null | undefined): string | null {
  const kg = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(kg) || kg <= DELIVERY_MAX_ORDER_WEIGHT_KG) return null;
  return `That is ${kg} kg, more than the ${DELIVERY_MAX_ORDER_WEIGHT_KG} kg our delivery partner takes per order, so customers could not order it. Did you mean grams? ${kg} g = ${kg / 1000} kg.`;
}
