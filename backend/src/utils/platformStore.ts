import Seller from "../models/Seller";

/**
 * Hello Local's own store ("Hello Local Admin Store", managed from Admin Store
 * Settings) sells the admin catalog. It is the platform itself, so it never needs
 * a seller subscription. It is marked with `isPlatformStore: true`, which only the
 * server sets (never from a request body).
 */

export const ADMIN_STORE_DEFAULT_EMAIL = "admin-store@hellolocal.com";
export const ADMIN_STORE_DEFAULT_MOBILE = "9999999999";

/** How the admin store was found before the flag existed (kept so nothing is lost on upgrade). */
const LEGACY_ADMIN_STORE_MATCH = {
  $or: [
    { email: ADMIN_STORE_DEFAULT_EMAIL },
    { mobile: ADMIN_STORE_DEFAULT_MOBILE },
    { category: "Admin" },
  ],
};

/** True when the seller may sell now: Hello Local's own store, or an active, unexpired subscription. */
export function hasActiveSubscription(seller: any, now: Date = new Date()): boolean {
  if (seller?.isPlatformStore === true) return true;
  const sub = seller?.subscription;
  return !!(sub && sub.status === "active" && sub.endDate && new Date(sub.endDate) >= now);
}

/** Seller query clause with the same meaning as `hasActiveSubscription`. Use inside `$and`. */
export function sellingSellerClause(now: Date = new Date()) {
  return {
    $or: [
      { "subscription.status": "active", "subscription.endDate": { $gte: now } },
      { isPlatformStore: true },
    ],
  };
}

/** The admin store: the flagged one first, otherwise the one found the old way. */
export async function findAdminStore() {
  const flagged = await Seller.findOne({ isPlatformStore: true });
  if (flagged) return flagged;
  return Seller.findOne(LEGACY_ADMIN_STORE_MATCH);
}

/** Startup: make sure the existing admin store carries the flag. Safe to run every time. */
export async function ensurePlatformStoreFlag(): Promise<void> {
  try {
    const store: any = await findAdminStore();
    if (store && store.isPlatformStore !== true) {
      await Seller.updateOne({ _id: store._id }, { $set: { isPlatformStore: true } });
      console.log(`[Platform Store] Marked "${store.storeName || store._id}" as Hello Local's own store (no subscription needed).`);
    }
  } catch (error: any) {
    console.error("[Platform Store] Could not mark the admin store:", error?.message);
  }
}
