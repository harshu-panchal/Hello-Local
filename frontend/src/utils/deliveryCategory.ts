/**
 * Goods category for the delivery partner. Any wording is allowed (2–60
 * characters, no markup or control characters, same rule as the server).
 * Adloggs' own categories come first; anything else is sent to Adloggs as
 * "Others-<your text>" by the server.
 */
export const DELIVERY_CATEGORY_SUGGESTIONS = [
  "Grocery",
  "Food and Beverage",
  "Electronics",
  "Electric",
  "Pharma",
  "Fashion & Clothing",
  "Jewellery & Accessories",
  "Home & Kitchen",
  "Beauty & Personal Care",
  "Books & Stationery",
  "Gifts",
];

export const DELIVERY_CATEGORY_MAX_LENGTH = 60;

/** The category as it will be saved, or null when it cannot be used. */
export function normalizeDeliveryCategory(value: string): string | null {
  if (/[\u0000-\u001f\u007f<>]/.test(value)) return null;
  const text = value.trim().replace(/\s+/g, " ");
  return text.length >= 2 && text.length <= DELIVERY_CATEGORY_MAX_LENGTH ? text : null;
}

export const DELIVERY_CATEGORY_HINT = 'Pick Grocery, Food and Beverage, Electronics, Electric or Pharma if it fits; otherwise type your own, e.g. "Jewellery & Accessories".';

const PICKUP_PINCODE = /^[1-9][0-9]{5}$/;

/** Pickup details a store is missing ([] = complete). Same rule as the server. */
export function missingPickupDetails(seller: { pickupPincode?: string | null; pickupState?: string | null; adloggsOrderCategory?: string | null } | null | undefined): string[] {
  const missing: string[] = [];
  if (!seller?.pickupPincode || !PICKUP_PINCODE.test(seller.pickupPincode)) missing.push("pickup pincode");
  if (!seller?.pickupState?.trim()) missing.push("pickup state");
  if (!normalizeDeliveryCategory(seller?.adloggsOrderCategory ?? "")) missing.push("what you sell");
  return missing;
}

/** Fired after a seller saves pickup details, so banners refresh without a reload. */
export const PICKUP_DETAILS_SAVED_EVENT = "seller-pickup-details-saved";
