/**
 * Goods category sent to the delivery partner (Adloggs accepts any text).
 * Same rule as the server's normalizeAdloggsCategory: 2–60 characters,
 * no markup or control characters. The list is only suggestions.
 */
export const DELIVERY_CATEGORY_SUGGESTIONS = [
  "Grocery",
  "Food and Beverage",
  "Fashion & Clothing",
  "Jewellery & Accessories",
  "Electronics",
  "Home & Kitchen",
  "Beauty & Personal Care",
  "Health & Pharmacy",
  "Books & Stationery",
  "Gifts",
  "Others",
];

export const DELIVERY_CATEGORY_MAX_LENGTH = 60;

/** The category as it will be saved, or null when it cannot be used. */
export function normalizeDeliveryCategory(value: string): string | null {
  if (/[\u0000-\u001f\u007f<>]/.test(value)) return null;
  const text = value.trim().replace(/\s+/g, " ");
  return text.length >= 2 && text.length <= DELIVERY_CATEGORY_MAX_LENGTH ? text : null;
}

export const DELIVERY_CATEGORY_HINT = 'Type anything, e.g. "Grocery" or "Jewellery & Accessories", or pick a suggestion.';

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
