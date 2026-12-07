import mongoose, { ClientSession } from "mongoose";
import { hasActiveSubscription } from "../utils/platformStore";
import crypto from "crypto";
import Customer from "../models/Customer";
import Product from "../models/Product";
import Seller from "../models/Seller";
import { effectiveUnitPrice, findVariation, normalizeSelector } from "../utils/productVariation";
import { calculateDistance } from "../utils/locationHelper";
import { orderError } from "./orderTransactionService";
import { outOfStockMessage } from "./stockService";
import { priceOrder } from "./orderPricingService";
import { resolveProviderForNewOrder, getDeliveryProviderState } from "./deliveryProviderService";
import { CheckoutServiceability, checkCheckoutServiceability, routesForCheckout, verificationCovers } from "./adloggs/adloggsServiceability";
import { adloggsIneligibleStores, missingPickupDetails, ADLOGGS_MAX_ORDER_WEIGHT_KG, formatWeight } from "./adloggs/adloggsPayload";
import { adloggsCapabilities } from "./adloggs/adloggsConfig";

/**
 * Pre-transaction Adloggs serviceability check (network I/O, never inside a
 * MongoDB transaction). Returns null when the active provider is not Adloggs.
 * Throws a 409 naming the unserviceable stores when any route fails.
 */
export async function precheckAdloggsCheckout(body: any): Promise<CheckoutServiceability | null> {
  const state = await getDeliveryProviderState();
  if (!state.deliveryAvailable || state.activeProvider !== "ADDLOGS") return null;
  const paymentMethod = body?.paymentMethod || "COD";
  if (paymentMethod === "COD" && !adloggsCapabilities().codReady) return null; // prepareCheckout refuses it with a clear message
  const productIds = (Array.isArray(body?.items) ? body.items : [])
    .map((item: any) => String(item?.product?.id || item?.product?._id || item?.productId || ""))
    .filter((id: string) => mongoose.Types.ObjectId.isValid(id));
  const products = await Product.find({ _id: { $in: productIds } }).select("seller shippingWeightKg productName").lean();
  const sellers = await Seller.find({ _id: { $in: [...new Set(products.map((p: any) => String(p.seller)))] } })
    .select("storeName location latitude longitude pickupPincode pickupState adloggsOrderCategory").lean();
  // Ineligible sellers/products are never committed to Adloggs (no validation bypass).
  // The customer is told which ITEMS to remove (they cannot fix a store's setup).
  const ineligible = adloggsIneligibleStores(sellers as any[], products as any[]);
  if (ineligible.length) {
    const unreadyStores = new Set(sellers.filter((seller: any) => missingPickupDetails(seller).length).map((seller: any) => String(seller._id)));
    const blockedItems = products.filter((product: any) => unreadyStores.has(String(product.seller))
      || !(typeof product.shippingWeightKg === "number" && product.shippingWeightKg > 0)).map((product: any) => product.productName);
    orderError(cannotDeliverItemsMessage(blockedItems), 409);
  }
  // Adloggs takes at most 15 kg per order (one store's shipment): refuse here, before any payment.
  const tooHeavy = tooHeavyMessage(Array.isArray(body?.items) ? body.items : [], products as any[], sellers as any[]);
  if (tooHeavy) orderError(tooHeavy, 409);
  const latitude = Number(body?.address?.latitude);
  const longitude = Number(body?.address?.longitude);
  const verification = await checkCheckoutServiceability(
    routesForCheckout(sellers as any[], { latitude, longitude, pincode: body?.address?.pincode }, paymentMethod));
  if (!verification.allServiceable) {
    // Observed on the real dev API: "Cod is not allowed for this merchant" until Adloggs enables COD for our account.
    if (paymentMethod === "COD" && verification.routes.some(route => /cod is not allowed/i.test(route.message || ""))) {
      orderError("Cash on delivery isn't available with our delivery partner right now. Please pay online.", 409);
    }
    orderError(serviceabilityMessage(verification, sellers as any[], products as any[], paymentMethod), 409);
  }
  return verification;
}

/**
 * Message when one store's items weigh more than Adloggs accepts per order,
 * or null when every store is within the limit (unknown weights are handled
 * by the eligibility check before this).
 */
export function tooHeavyMessage(
  items: any[],
  products: Array<{ _id: unknown; seller: unknown; shippingWeightKg?: number | null }>,
  sellers: Array<{ _id: unknown; storeName?: string }>,
): string | null {
  const productById = new Map(products.map(product => [String(product._id), product]));
  const weightBySeller = new Map<string, number>();
  for (const item of items) {
    const product = productById.get(String(item?.product?.id || item?.product?._id || item?.productId || ""));
    const quantity = Number(item?.quantity);
    if (!product || !Number.isFinite(quantity) || quantity <= 0 || typeof product.shippingWeightKg !== "number") continue;
    const seller = String(product.seller);
    weightBySeller.set(seller, (weightBySeller.get(seller) || 0) + product.shippingWeightKg * quantity);
  }
  for (const [sellerId, weight] of weightBySeller) {
    if (weight > ADLOGGS_MAX_ORDER_WEIGHT_KG) {
      const store = sellers.find(seller => String(seller._id) === sellerId)?.storeName || "one store";
      return `Your order is too heavy for delivery: about ${formatWeight(weight)} from ${store}, and the limit is ${ADLOGGS_MAX_ORDER_WEIGHT_KG} kg per store. Please reduce the quantity to continue.`;
    }
  }
  return null;
}

/** "Bracelet", "Bracelet and Ring", "Bracelet, Ring, Chain and 2 more". */
function itemList(names: string[]): string {
  const unique = [...new Set(names.filter(Boolean).map(name => `"${name}"`))];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length <= 3) return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
  return `${unique.slice(0, 3).join(", ")} and ${unique.length - 3} more`;
}

/** What to tell a customer whose cart has items that cannot be delivered right now. */
export function cannotDeliverItemsMessage(productNames: string[]): string {
  const list = itemList(productNames);
  if (!list) return "Some items in your cart can't be delivered right now. Please remove them to continue.";
  const many = new Set(productNames.filter(Boolean)).size > 1;
  return `Sorry, ${list} can't be delivered right now. Please remove ${many ? "them" : "it"} to continue.`;
}

/**
 * Plain-language reason for a failed delivery check, by its actual cause:
 * the partner being unreachable is not the customer's address.
 */
export function serviceabilityMessage(
  verification: CheckoutServiceability,
  sellers: Array<{ _id: unknown; storeName?: string }>,
  products: Array<{ seller: unknown; productName?: string }>,
  paymentMethod: string = "COD",
): string {
  const failed = verification.routes.filter(route => !route.serviceable);
  // No answer at all (or the partner failed): a temporary problem, worth retrying.
  if (!failed.length || failed.some(route => route.reason === "PROVIDER_ERROR")) {
    return "We couldn't confirm delivery right now. Please try again in a minute.";
  }
  if (failed.some(route => route.reason === "MISSING_DATA" && /^Delivery pincode/.test(route.message || ""))) {
    return "Please add a valid 6-digit pincode to your delivery address and try again.";
  }
  if (failed.some(route => route.reason === "MISSING_DATA" && /^Delivery location/.test(route.message || ""))) {
    return "Please pin your delivery location on the map and try again.";
  }
  // No rider free right now (seen flipping within seconds, mostly for COD): a passing state, not the address.
  if (failed.some(route => route.temporary)) {
    return paymentMethod === "COD"
      ? "Cash on delivery isn't available right now. Please try again in a few minutes or pay online."
      : "Delivery isn't available right now. Please try again in a few minutes.";
  }
  const blockedSellers = new Set(failed.map(route => route.sellerId));
  if (failed.some(route => route.reason === "MISSING_DATA")) {
    // The store's own pickup location is incomplete: the customer can only remove its items.
    return cannotDeliverItemsMessage(products.filter(product => blockedSellers.has(String(product.seller))).map(product => product.productName ?? ""));
  }
  const storeNames = sellers.filter(seller => blockedSellers.has(String(seller._id))).map(seller => seller.storeName).filter(Boolean) as string[];
  const stores = storeNames.length ? itemList(storeNames).replace(/"/g, "") : "One of the stores in your cart";
  return `${stores} can't deliver to this address. Try another address, or remove ${storeNames.length > 1 ? "their" : "its"} items.`;
}

async function read(query: any, session?: ClientSession) { return session ? query.session(session) : query; }

export function checkoutIdentity(body: any) {
  const lines = (body.items || []).map((item: any) => ({
    product: String(item?.product?.id || item?.product?._id || item?.productId || ""),
    variant: normalizeSelector(item.variant ?? item.variation), quantity: Number(item.quantity),
  })).sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return crypto.createHash("sha256").update(JSON.stringify({ lines, address: body.address,
    paymentMethod: body.paymentMethod || "COD", coupon: body.couponCode || "", tip: Number(body.tipAmount) || 0, gstin: body.gstin || "" })).digest("hex");
}

export async function prepareCheckout(userId: string, body: any, session?: ClientSession,
  options: { adloggsVerification?: CheckoutServiceability | null } = {}) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) orderError("Your cart must contain between 1 and 100 items.");
  if (!body.address || typeof body.address !== "object") orderError("A delivery address is required.");
  const latitude = Number(body.address.latitude);
  const longitude = Number(body.address.longitude);
  if (body.address.latitude == null || body.address.longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) orderError("Valid delivery coordinates are required.");
  const paymentMethod = body.paymentMethod || "COD";
  if (!["COD", "Online"].includes(paymentMethod)) orderError("Unsupported payment method.");
  // Delivery availability gate (Phase 2): refuse before any stock, pricing or
  // write work when no delivery provider can take the order. On order
  // creation this runs inside the checkout transaction, so a refusal leaves
  // nothing behind. The resolved provider is recorded on the order.
  const deliveryProvider = await resolveProviderForNewOrder(session);
  // Adloggs COD only when its capability is on (Adloggs collects and settles the cash).
  if (deliveryProvider === "ADDLOGS" && paymentMethod === "COD" && !adloggsCapabilities().codReady) {
    orderError("Cash on delivery is not available for this delivery partner yet. Please pay online.", 409);
  }
  const customer = await read(Customer.findById(userId), session);
  if (!customer || customer.status !== "Active") orderError("An active customer account is required.", 403);
  const gstin = String(body.gstin || "").trim().toUpperCase();
  if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin)) orderError("Invalid GSTIN format.");
  const resolved: any[] = [];
  const quantities = new Map<string, number>();
  const sellerIds = new Set<string>();
  for (const item of body.items) {
    const productId = String(item?.product?.id || item?.product?._id || item?.productId || "");
    if (!mongoose.Types.ObjectId.isValid(productId)) orderError("Invalid product in cart.");
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) orderError("Invalid item quantity.");
    const product = await read(Product.findById(productId), session);
    if (!product) orderError("A product in your cart is no longer available. Please remove it to continue.");
    if (product.status !== "Active" || !product.publish) orderError(`Sorry, "${product.productName}" is no longer available. Please remove it to continue.`);
    const totalQuantity = (quantities.get(productId) || 0) + quantity;
    quantities.set(productId, totalQuantity);
    if (product.totalAllowedQuantity && totalQuantity > product.totalAllowedQuantity) orderError(`You can order at most ${product.totalAllowedQuantity} of "${product.productName}".`);
    const selector = normalizeSelector(item.variant ?? item.variation);
    const hasVariations = product.variations?.length > 0;
    const variation = hasVariations ? findVariation(product.variations, selector) : null;
    if (hasVariations && !variation) orderError(`Please choose a valid option for "${product.productName}".`);
    if (!hasVariations && selector) orderError("This product has no selectable variants.");
    if (variation?.status === "Sold out") orderError(outOfStockMessage(product.productName, product.variations.length > 1 ? String(variation.value || variation.title || "").trim() || undefined : undefined));
    if (variation && Number(variation.price) < 0) orderError("This product is not priced correctly.");
    const unitPrice = effectiveUnitPrice(product, variation);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) orderError("This product is not priced correctly.");
    resolved.push({ product, quantity, selector, variation, unitPrice });
    sellerIds.add(String(product.seller));
  }
  const cartSellers: any[] = [];
  for (const sellerId of sellerIds) {
    const seller = await read(Seller.findById(sellerId), session);
    if (!seller || seller.status !== "Approved") orderError("A seller is not currently accepting orders.", 403);
    cartSellers.push(seller);
    const sub = seller.subscription;
    const hasActiveSub = hasActiveSubscription(seller);
    if (!hasActiveSub && (sub || process.env.NODE_ENV !== 'test')) {
      // The subscription is an internal reason; the customer only needs to know the store is closed for orders.
      orderError(`${seller.storeName || 'A store in your cart'} isn't accepting orders right now. Please remove its items to continue.`, 403);
    }
    const lat = seller.location?.coordinates?.[1] ?? Number(seller.latitude);
    const lng = seller.location?.coordinates?.[0] ?? Number(seller.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || calculateDistance(latitude, longitude, lat, lng) > (seller.serviceRadiusKm || 10)) orderError(`${seller.storeName} cannot deliver to this address.`, 403);
  }
  // Adloggs: every seller → customer route must have been verified serviceable
  // (outside this transaction) for exactly these sellers, address and payment
  // method, and the verification must still be fresh. Otherwise refuse; the
  // order is not created and nothing is reserved.
  if (deliveryProvider === "ADDLOGS") {
    const routes = routesForCheckout(cartSellers, { latitude, longitude, pincode: body.address.pincode }, paymentMethod);
    if (!verificationCovers(options.adloggsVerification, routes)) {
      orderError("Delivery availability for your address could not be confirmed. Please try again.", 409);
    }
  }
  const quote = await priceOrder({
    lines: resolved.map(line => ({ productId: String(line.product._id), sellerId: String(line.product.seller), unitPrice: line.unitPrice,
      quantity: line.quantity, taxRefId: line.product.tax,
      categoryIds: [line.product.category, line.product.subcategory, line.product.subSubCategory].filter(Boolean).map(String) })),
    customerId: userId, deliveryLat: latitude, deliveryLng: longitude, couponCode: body.couponCode, tipAmount: body.tipAmount, session,
  });
  return { customer, resolved, latitude, longitude, paymentMethod, gstin, deliveryProvider, ...quote };
}
