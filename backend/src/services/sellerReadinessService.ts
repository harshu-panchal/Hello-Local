import Seller from "../models/Seller";
import { missingPickupDetails } from "./adloggs/adloggsPayload";

/**
 * "Stop bad data at the source": a store needs pickup details (pincode, state,
 * goods category) before it can be approved or publish products, and every new
 * product needs a shipping weight. Products already live are never touched here.
 */

export const SHIPPING_WEIGHT_REQUIRED_MESSAGE = "Shipping weight per unit (kg) is required, e.g. 0.5 for 500 g.";
export const PICKUP_DETAILS_TO_PUBLISH_MESSAGE =
  "Add your store's pickup details (pincode, state and what you sell) in Account Settings → Map & Delivery Radius before publishing, so customers can order.";
export const SAVED_HIDDEN_NOTE =
  "It is saved as hidden: add your store's pickup details (Account Settings → Map & Delivery Radius) to publish it.";

/** true / "true" as sent by forms and JSON clients. */
export const wantsPublish = (value: unknown) => value === true || value === "true";

/** Missing pickup details of a seller ([] = ready). An unknown seller counts as not ready. */
export async function sellerMissingPickupDetails(sellerId: unknown): Promise<string[]> {
  const seller: any = await Seller.findById(sellerId, "pickupPincode pickupState adloggsOrderCategory");
  return missingPickupDetails(seller);
}

export async function sellerHasPickupDetails(sellerId: unknown): Promise<boolean> {
  return (await sellerMissingPickupDetails(sellerId)).length === 0;
}

/** Message an admin sees when approving a store that has no pickup details. */
export const approvalBlockedMessage = (missing: string[]) =>
  `This store can't be approved yet: it has no ${missing.join(", ")}. Ask the seller to add them (Account Settings → Map & Delivery Radius) or add them in Delivery Partner → Overview → Fix.`;
