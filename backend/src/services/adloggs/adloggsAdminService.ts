import mongoose from "mongoose";
import AppSettings from "../../models/AppSettings";
import Seller from "../../models/Seller";
import { AdloggsClient } from "./adloggsClient";
import { adloggsCapabilities } from "./adloggsConfig";
import { AdloggsError } from "./adloggsErrors";
import { normalizeAdloggsCategory, ADLOGGS_CATEGORY_MIN_LENGTH, ADLOGGS_CATEGORY_MAX_LENGTH } from "./adloggsPayload";
import { normalizeShippingWeight } from "../../utils/shippingWeight";

/**
 * Admin-only Adloggs operations. Nothing here returns or logs the API key,
 * books a delivery or moves money. The connectivity test uses the documented
 * non-booking wallet-balance endpoint.
 */

export async function getAdloggsAdminStatus() {
  const client = new AdloggsClient();
  const config = client.config();
  const capabilities = adloggsCapabilities(config);
  const settings: any = await AppSettings.findOne({}).select("adloggsDiagnostics").lean();
  const diagnostics = settings?.adloggsDiagnostics ?? {};
  return {
    environment: config.environment,
    integrationEnabled: config.integrationEnabled,
    apiKeyConfigured: config.hasApiKey,
    capabilities,
    connectivity: {
      verified: diagnostics.lastConnectivityOk === true,
      lastCheckedAt: diagnostics.lastConnectivityCheckAt ?? null,
      lastError: diagnostics.lastConnectivityError ?? null,
    },
    wallet: diagnostics.wallet ?? null,
  };
}

export type WalletView =
  | { state: "NOT_CONFIGURED"; message: string }
  | { state: "UNAVAILABLE"; message: string; lastVerified: { balance?: string; retrievedAt: Date } | null }
  | { state: "WALLET_NOT_ENABLED"; retrievedAt: Date }
  | { state: "VERIFIED"; balance: string; currency: "INR"; retrievedAt: Date };

/** Fetch the wallet balance (also serves as the connectivity test). Never fabricates a balance. */
export async function checkAdloggsWallet(client = new AdloggsClient(), now = new Date()): Promise<WalletView> {
  if (!adloggsCapabilities(client.config()).apiAccessAllowed) {
    return { state: "NOT_CONFIGURED", message: "Adloggs is not enabled for API access in this environment." };
  }
  try {
    const result = await client.getWalletBalance();
    const wallet = result.state === "VERIFIED" ? { state: "VERIFIED", balance: result.balance, retrievedAt: now } : { state: "WALLET_NOT_ENABLED", retrievedAt: now };
    await AppSettings.updateOne({}, { $set: { "adloggsDiagnostics.lastConnectivityCheckAt": now, "adloggsDiagnostics.lastConnectivityOk": true,
      "adloggsDiagnostics.wallet": wallet }, $unset: { "adloggsDiagnostics.lastConnectivityError": "" } });
    return result.state === "VERIFIED"
      ? { state: "VERIFIED", balance: result.balance, currency: "INR", retrievedAt: now }
      : { state: "WALLET_NOT_ENABLED", retrievedAt: now };
  } catch (error) {
    const message = error instanceof AdloggsError ? `${error.kind}: ${error.message}` : "Wallet balance unavailable.";
    await AppSettings.updateOne({}, { $set: { "adloggsDiagnostics.lastConnectivityCheckAt": now, "adloggsDiagnostics.lastConnectivityOk": false,
      "adloggsDiagnostics.lastConnectivityError": message.slice(0, 300) } });
    const previous: any = await AppSettings.findOne({}).select("adloggsDiagnostics.wallet").lean();
    const last = previous?.adloggsDiagnostics?.wallet;
    return { state: "UNAVAILABLE", message, lastVerified: last?.state === "VERIFIED" ? { balance: last.balance, retrievedAt: last.retrievedAt } : null };
  }
}

const CATEGORY_MESSAGE = `Goods category must be ${ADLOGGS_CATEGORY_MIN_LENGTH}–${ADLOGGS_CATEGORY_MAX_LENGTH} characters of plain text (for example "Grocery" or "Jewellery & Accessories").`;

/**
 * Pickup fields from a settings form. Blank values are skipped (left unchanged);
 * filled values must be valid. Returns the fields to save, or an error message.
 */
export function pickupFieldsFromForm(input: { pickupPincode?: unknown; pickupState?: unknown; adloggsOrderCategory?: unknown }):
  { ok: true; set: Record<string, string> } | { ok: false; message: string } {
  const set: Record<string, string> = {};
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : value == null ? "" : null);
  const pincode = text(input.pickupPincode), state = text(input.pickupState), category = text(input.adloggsOrderCategory);
  if (pincode === null || state === null || category === null) return { ok: false, message: "Pickup details must be text." };
  if (pincode) {
    if (!/^[1-9][0-9]{5}$/.test(pincode)) return { ok: false, message: "Pickup pincode must be a 6-digit Indian pincode." };
    set.pickupPincode = pincode;
  }
  if (state) {
    if (state.length > 100) return { ok: false, message: "Pickup state must be at most 100 characters." };
    set.pickupState = state;
  }
  if (category) {
    const normalized = normalizeAdloggsCategory(input.adloggsOrderCategory);
    if (!normalized) return { ok: false, message: CATEGORY_MESSAGE };
    set.adloggsOrderCategory = normalized;
  }
  return { ok: true, set };
}

/**
 * Admin sets a seller's Adloggs pickup profile from verified information.
 * Validated strictly; nothing is inferred.
 */
export async function updateSellerAdloggsProfile(sellerId: string, body: any): Promise<{ ok: boolean; message: string; status?: number }> {
  if (!mongoose.Types.ObjectId.isValid(sellerId)) return { ok: false, message: "Invalid seller id.", status: 400 };
  const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : null;
  const allowed = ["pickupPincode", "pickupState", "adloggsOrderCategory"];
  if (!keys || !keys.length || keys.some(key => !allowed.includes(key))) return { ok: false, message: `Only ${allowed.join(", ")} can be set.`, status: 400 };
  const set: Record<string, string> = {};
  if ("pickupPincode" in body) {
    if (typeof body.pickupPincode !== "string" || !/^[1-9][0-9]{5}$/.test(body.pickupPincode)) return { ok: false, message: "pickupPincode must be a 6-digit Indian pincode.", status: 400 };
    set.pickupPincode = body.pickupPincode;
  }
  if ("pickupState" in body) {
    if (typeof body.pickupState !== "string" || !body.pickupState.trim() || body.pickupState.length > 100) return { ok: false, message: "pickupState is required (max 100 characters).", status: 400 };
    set.pickupState = body.pickupState.trim();
  }
  if ("adloggsOrderCategory" in body) {
    const category = normalizeAdloggsCategory(body.adloggsOrderCategory);
    if (!category) return { ok: false, message: CATEGORY_MESSAGE, status: 400 };
    set.adloggsOrderCategory = category;
  }
  const result = await Seller.updateOne({ _id: sellerId }, { $set: set }, { runValidators: true });
  return result.matchedCount ? { ok: true, message: "Seller Adloggs pickup profile updated." } : { ok: false, message: "Seller not found.", status: 404 };
}

/**
 * Phase 7: which Hello Local data is still missing before Adloggs bookings can
 * be prepared (admin readiness summary). Read-only; makes no provider calls.
 */
export async function getAdloggsDataReadiness(limit = 20) {
  const Product = (await import("../../models/Product")).default;
  const sellerBase = { status: "Approved" };
  const missingSeller = { ...sellerBase, $or: [
    { pickupPincode: { $in: [null, ""] } }, { pickupState: { $in: [null, ""] } }, { adloggsOrderCategory: { $in: [null, ""] } },
  ] };
  const productBase = { status: "Active", publish: true };
  const missingWeight = { ...productBase, $or: [{ shippingWeightKg: { $exists: false } }, { shippingWeightKg: null }] };
  const [sellersTotal, sellersMissing, sellerRows, productsTotal, productsMissing, bySeller] = await Promise.all([
    Seller.countDocuments(sellerBase),
    Seller.countDocuments(missingSeller),
    Seller.find(missingSeller).select("storeName pickupPincode pickupState adloggsOrderCategory").limit(limit).lean(),
    Product.countDocuments(productBase),
    Product.countDocuments(missingWeight),
    Product.aggregate([{ $match: missingWeight }, { $group: { _id: "$seller", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: limit }]),
  ]);
  const names = new Map((await Seller.find({ _id: { $in: bySeller.map((row: any) => row._id) } }).select("storeName").lean())
    .map((seller: any) => [String(seller._id), seller.storeName]));
  const config = new AdloggsClient().config();
  return {
    policy: { pickupWindowConfigured: config.pickupWindowMinutes !== null },
    sellers: {
      approved: sellersTotal, missingPickupDetails: sellersMissing,
      examples: sellerRows.map((seller: any) => ({ id: String(seller._id), storeName: seller.storeName ?? "",
        current: { pickupPincode: seller.pickupPincode ?? "", pickupState: seller.pickupState ?? "", adloggsOrderCategory: seller.adloggsOrderCategory ?? "" },
        missing: [!seller.pickupPincode && "pickup pincode", !seller.pickupState && "pickup state", !seller.adloggsOrderCategory && "goods category"].filter(Boolean) })),
    },
    products: {
      activePublished: productsTotal, missingShippingWeight: productsMissing,
      bySeller: bySeller.map((row: any) => ({ sellerId: String(row._id), storeName: names.get(String(row._id)) ?? "", count: row.count })),
    },
  };
}

/**
 * Latest received Adloggs webhook events (admin evidence for the Go-Live test
 * cases). Only stored facts: no OTPs, phones or locations are ever kept.
 */
export async function listRecentAdloggsWebhookEvents(limit = 30) {
  const AdloggsWebhookEvent = (await import("../../models/AdloggsWebhookEvent")).default;
  const { ADLOGGS_STATUS_BY_CODE, ADLOGGS_STATUS_LABELS } = await import("./adloggsStatus");
  const events: any[] = await AdloggsWebhookEvent.find({}).sort({ receivedAt: -1 }).limit(Math.min(Math.max(limit, 1), 100))
    .select("orderUuid partnerOrderId statusCode riderName receivedAt state").lean();
  return events.map(event => {
    const status = ADLOGGS_STATUS_BY_CODE[event.statusCode];
    return {
      receivedAt: event.receivedAt,
      statusCode: event.statusCode,
      statusLabel: status ? ADLOGGS_STATUS_LABELS[status] : `Unknown code ${event.statusCode}`,
      partnerOrderId: event.partnerOrderId ?? null,
      orderUuid: event.orderUuid,
      riderName: event.riderName ?? null,
      // APPLIED = matched a Hello Local shipment; UNMATCHED = received and stored (e.g. API-created test orders).
      result: event.state,
    };
  });
}

/** Active, published products without a shipping weight (the ones Adloggs cannot book). */
export async function listProductsMissingWeight(limit = 100) {
  const Product = (await import("../../models/Product")).default;
  const rows: any[] = await Product.find({ status: "Active", publish: true, $or: [{ shippingWeightKg: { $exists: false } }, { shippingWeightKg: null }] })
    .select("productName mainImage seller").populate("seller", "storeName").sort({ productName: 1 }).limit(limit).lean();
  return rows.map(row => ({
    id: String(row._id),
    productName: row.productName ?? "",
    image: row.mainImage ?? "",
    storeName: row.seller && typeof row.seller === "object" ? row.seller.storeName ?? "" : "",
  }));
}

/** Sets only the shipping weight (kg) of one product. Nothing else on the product changes. */
export async function setProductShippingWeight(productId: string, value: unknown): Promise<{ ok: boolean; message: string; status?: number }> {
  if (!mongoose.Types.ObjectId.isValid(productId)) return { ok: false, message: "Invalid product id.", status: 400 };
  const weight = normalizeShippingWeight(value);
  if (weight === null || weight === "INVALID") return { ok: false, message: "Enter a weight between 0.001 and 1000 kg.", status: 400 };
  const Product = (await import("../../models/Product")).default;
  const result = await Product.updateOne({ _id: productId }, { $set: { shippingWeightKg: weight } }, { runValidators: true });
  return result.matchedCount ? { ok: true, message: "Shipping weight saved." } : { ok: false, message: "Product not found.", status: 404 };
}
