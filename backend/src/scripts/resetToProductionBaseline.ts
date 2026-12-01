/**
 * ONE-TIME CLEANUP: remove all testing data before real go-live.
 *
 * KEEPS
 *   - All admin logins (Admin, Role, SettingAuditLog)
 *   - The customer given by --keep-customer: account + saved addresses only
 *   - The seller given by --keep-seller: account + products (+ their stock, suppliers, subscription payments)
 *   - Hello Local Admin Store: account + products (same)
 *   - All platform setup: categories, subcategories, header categories, brands, taxes,
 *     subscription plans, coupons, FAQs, policies, payment methods, app settings, banners,
 *     home sections, promo strip, bestseller cards, lowest prices, shops, shop ads
 *   - Logged-out tokens (RevokedToken) so old sessions stay logged out
 *
 * REMOVES
 *   - Every other customer, seller and delivery partner, and everything they own
 *   - All orders, payments, refunds, returns, reviews, commissions, wallet history,
 *     withdrawals, settlements, cash collections, deliveries, Adloggs shipments and
 *     webhook events, notifications, carts, wishlists, OTPs, contact inquiries, ad
 *     requests, bill counters, and the temporary order/ad lock records
 *
 * RESETS
 *   - Kept customer: order totals, wallet and donation totals to 0
 *   - Kept sellers: wallet balance to 0 (their wallet history is removed)
 *   - Kept products: rating and review count to 0 (reviews are removed)
 *   - Coupons: usage count to 0; removed products/sellers dropped from coupon targets
 *   - Home sections, promo strip, shops, lowest prices: removed products dropped
 *   - Platform wallet totals to 0
 *
 * USAGE (from the backend folder; uses MONGODB_URI from the environment / .env)
 *   Preview only (changes nothing):
 *     npx tsx src/scripts/resetToProductionBaseline.ts --keep-customer=<10-digit phone> --keep-seller=<10-digit mobile>
 *   Run for real (only after a backup, ideally first on a copy of the database): add
 *     --execute --backup-taken --confirm-db=<database name>
 *   (The phone numbers are inputs on purpose: no account number is written into the code.)
 *
 * Re-runnable: running it again removes nothing new and changes nothing.
 */
import dotenv from "dotenv";
import mongoose from "mongoose";

import Address from "../models/Address";
import AdloggsWebhookEvent from "../models/AdloggsWebhookEvent";
import Admin from "../models/Admin";
import AppSettings from "../models/AppSettings";
import BestsellerCard from "../models/BestsellerCard";
import BillCounter from "../models/BillCounter";
import Brand from "../models/Brand";
import Cart from "../models/Cart";
import CartItem from "../models/CartItem";
import CashCollection from "../models/CashCollection";
import Category from "../models/Category";
import Commission from "../models/Commission";
import Contact from "../models/Contact";
import Coupon from "../models/Coupon";
import Customer from "../models/Customer";
import Delivery from "../models/Delivery";
import DeliveryAssignment from "../models/DeliveryAssignment";
import DeliveryTracking from "../models/DeliveryTracking";
import FAQ from "../models/FAQ";
import HeaderCategory from "../models/HeaderCategory";
import HomeSection from "../models/HomeSection";
import Inventory from "../models/Inventory";
import LowestPricesProduct from "../models/LowestPricesProduct";
import Notification from "../models/Notification";
import NotificationRead from "../models/NotificationRead";
import Order from "../models/Order";
import OrderEffect from "../models/OrderEffect";
import OrderItem from "../models/OrderItem";
import Otp from "../models/Otp";
import Payment from "../models/Payment";
import PaymentMethod from "../models/PaymentMethod";
import PlatformWallet from "../models/PlatformWallet";
import Policy from "../models/Policy";
import Product from "../models/Product";
import PromoStrip from "../models/PromoStrip";
import Refund from "../models/Refund";
import Return from "../models/Return";
import Review from "../models/Review";
import RevokedToken from "../models/RevokedToken";
import Role from "../models/Role";
import Seller from "../models/Seller";
import SellerAdRequest from "../models/SellerAdRequest";
import SettingAuditLog from "../models/SettingAuditLog";
import Settlement from "../models/Settlement";
import Shipment from "../models/Shipment";
import ShipmentReconciliation from "../models/ShipmentReconciliation";
import Shop from "../models/Shop";
import ShopAd from "../models/ShopAd";
import SignupProof from "../models/SignupProof";
import SubCategory from "../models/SubCategory";
import SubscriptionPayment from "../models/SubscriptionPayment";
import SubscriptionPlan from "../models/SubscriptionPlan";
import Supplier from "../models/Supplier";
import Tax from "../models/Tax";
import WalletTransaction from "../models/WalletTransaction";
import Wishlist from "../models/Wishlist";
import WithdrawRequest from "../models/WithdrawRequest";

type Id = mongoose.Types.ObjectId;
const name = (model: any): string => model.collection.collectionName;

/** Collections removed completely (testing activity). Children are listed before parents. */
const REMOVE_ALL = [
  NotificationRead, Notification, OrderEffect, ShipmentReconciliation, Shipment, AdloggsWebhookEvent,
  DeliveryTracking, DeliveryAssignment, CashCollection, Commission, WalletTransaction, WithdrawRequest, Settlement,
  Refund, Return, Review, Payment, OrderItem, Order, CartItem, Cart, Wishlist, SellerAdRequest,
  Otp, SignupProof, Contact, BillCounter, Delivery,
];

/** Temporary lock/lease records (defined inside services, not in models/) for orders and ads. */
export const REMOVE_ALL_RAW = ["orderoperationlocks", "orderfinanceleases", "adschedulelocks"];

/** Collections never touched (accounts kept in full, or platform setup). */
export const KEEP_UNTOUCHED = [
  Admin, Role, SettingAuditLog, RevokedToken, AppSettings, BestsellerCard, Brand, Category, SubCategory,
  HeaderCategory, Tax, SubscriptionPlan, FAQ, Policy, PaymentMethod, ShopAd,
].map(name);

export interface KeepSet {
  customerIds: Id[];
  sellerIds: Id[];
  /** Products owned by the kept sellers (computed from the database). */
  productIds: Id[];
  /** Products and sellers that will be removed (used to clean coupon targets). */
  removedProductIds: Id[];
  removedSellerIds: Id[];
}

export interface Step {
  kind: "delete" | "update";
  collection: string;
  filter: Record<string, unknown>;
  update?: Record<string, unknown>;
  why: string;
}

/** The full cleanup, in a safe order. Pure: builds the plan, touches nothing. */
export function buildPlan(keep: KeepSet): Step[] {
  const notIn = (ids: Id[]) => ({ $nin: ids });
  const steps: Step[] = [
    ...REMOVE_ALL.map(model => ({ kind: "delete" as const, collection: name(model), filter: {}, why: "testing activity" })),
    ...REMOVE_ALL_RAW.map(collection => ({ kind: "delete" as const, collection, filter: {}, why: "temporary locks for test orders/ads" })),
  ];
  steps.push(
    { kind: "delete", collection: name(Address), filter: { customer: notIn(keep.customerIds) }, why: "addresses of removed customers" },
    { kind: "delete", collection: name(Customer), filter: { _id: notIn(keep.customerIds) }, why: "test customers" },
    { kind: "delete", collection: name(LowestPricesProduct), filter: { product: notIn(keep.productIds) }, why: "lowest-price entries for removed products" },
    { kind: "update", collection: name(HomeSection), filter: { products: { $elemMatch: notIn(keep.productIds) } },
      update: { $pull: { products: notIn(keep.productIds) } }, why: "drop removed products from home sections" },
    { kind: "update", collection: name(PromoStrip), filter: { featuredProducts: { $elemMatch: notIn(keep.productIds) } },
      update: { $pull: { featuredProducts: notIn(keep.productIds) } }, why: "drop removed products from the promo strip" },
    { kind: "update", collection: name(Shop), filter: { products: { $elemMatch: notIn(keep.productIds) } },
      update: { $pull: { products: notIn(keep.productIds) } }, why: "drop removed products from shops" },
    { kind: "update", collection: name(Coupon), filter: { applicableIds: { $in: [...keep.removedProductIds, ...keep.removedSellerIds] } },
      update: { $pull: { applicableIds: { $in: [...keep.removedProductIds, ...keep.removedSellerIds] } } }, why: "drop removed products/sellers from coupon targets" },
    { kind: "update", collection: name(Coupon), filter: { usageCount: { $ne: 0 } }, update: { $set: { usageCount: 0 } }, why: "coupon usage came from test orders" },
    { kind: "delete", collection: name(Inventory), filter: { $or: [{ seller: notIn(keep.sellerIds) }, { product: notIn(keep.productIds) }] }, why: "stock of removed sellers/products" },
    { kind: "delete", collection: name(Supplier), filter: { seller: notIn(keep.sellerIds) }, why: "suppliers of removed sellers" },
    { kind: "delete", collection: name(SubscriptionPayment), filter: { sellerId: notIn(keep.sellerIds) }, why: "subscription payments of removed sellers" },
    { kind: "delete", collection: name(Product), filter: { seller: notIn(keep.sellerIds) }, why: "products of removed sellers" },
    { kind: "delete", collection: name(Seller), filter: { _id: notIn(keep.sellerIds) }, why: "test sellers" },
    { kind: "update", collection: name(Customer), filter: { _id: { $in: keep.customerIds } },
      update: { $set: { totalOrders: 0, totalSpent: 0, walletAmount: 0, "donationStats.totalDonated": 0 } }, why: "kept customer: totals came from test orders" },
    { kind: "update", collection: name(Seller), filter: { _id: { $in: keep.sellerIds } },
      update: { $set: { balance: 0 } }, why: "kept sellers: wallet history is removed" },
    { kind: "update", collection: name(Product), filter: { seller: { $in: keep.sellerIds } },
      update: { $set: { rating: 0, reviewsCount: 0 } }, why: "kept products: reviews are removed" },
    { kind: "update", collection: name(PlatformWallet), filter: {},
      update: { $set: { totalPlatformEarning: 0, currentPlatformBalance: 0, totalAdminEarning: 0, pendingFromDeliveryBoy: 0, sellerPendingPayouts: 0, deliveryBoyPendingPayouts: 0 } },
      why: "platform totals came from test orders" },
  );
  return steps;
}

export interface StepResult { step: Step; matched: number; changed: number }

/** Minimal database surface used here (the MongoDB driver's Db fits it). */
export interface DbLike {
  collection(name: string): {
    countDocuments(filter: any): Promise<number>;
    deleteMany(filter: any): Promise<{ deletedCount?: number }>;
    updateMany(filter: any, update: any): Promise<{ modifiedCount?: number }>;
  };
}

/** Preview (execute=false: counts only) or run the plan. */
export async function runPlan(db: DbLike, steps: Step[], execute: boolean): Promise<StepResult[]> {
  const results: StepResult[] = [];
  for (const step of steps) {
    const collection = db.collection(step.collection);
    const matched = await collection.countDocuments(step.filter);
    let changed = 0;
    if (execute && matched > 0) {
      if (step.kind === "delete") changed = (await collection.deleteMany(step.filter)).deletedCount ?? 0;
      else changed = (await collection.updateMany(step.filter, step.update)).modifiedCount ?? 0;
    }
    results.push({ step, matched, changed });
  }
  return results;
}

const phoneVariants = (digits: string) => [digits, `+91${digits}`, `91${digits}`, `+91 ${digits}`];

/** Finds exactly one record, or explains why not. */
async function exactlyOne(model: any, filter: any, label: string): Promise<any> {
  const rows = await model.find(filter).select("_id storeName name sellerName").limit(3).lean();
  if (rows.length !== 1) throw new Error(`${label}: expected exactly 1 record, found ${rows.length}. Nothing was changed.`);
  return rows[0];
}

export async function resolveKeep(customerPhone: string, sellerMobile: string): Promise<{ keep: KeepSet; labels: string[] }> {
  const customer = await exactlyOne(Customer, { phone: { $in: phoneVariants(customerPhone) } }, `Customer ${customerPhone}`);
  const seller = await exactlyOne(Seller, { mobile: { $in: phoneVariants(sellerMobile) } }, `Seller ${sellerMobile}`);
  const { findAdminStore } = await import("../utils/platformStore");
  const adminStore: any = await findAdminStore();
  if (!adminStore) throw new Error("Hello Local Admin Store not found. Open Admin Store Settings once, then run again. Nothing was changed.");
  if (String(adminStore._id) === String(seller._id)) throw new Error("The kept seller and the admin store are the same record. Nothing was changed.");

  const sellerIds: Id[] = [seller._id, adminStore._id];
  const productIds: Id[] = (await Product.find({ seller: { $in: sellerIds } }).select("_id").lean()).map((row: any) => row._id);
  const removedProductIds: Id[] = (await Product.find({ seller: { $nin: sellerIds } }).select("_id").lean()).map((row: any) => row._id);
  const removedSellerIds: Id[] = (await Seller.find({ _id: { $nin: sellerIds } }).select("_id").lean()).map((row: any) => row._id);
  return {
    keep: { customerIds: [customer._id], sellerIds, productIds, removedProductIds, removedSellerIds },
    labels: [
      `Customer ${customerPhone}: ${customer.name || "(no name)"} [${customer._id}]`,
      `Seller ${sellerMobile}: ${seller.storeName || seller.sellerName} [${seller._id}]`,
      `Admin store: ${adminStore.storeName} [${adminStore._id}]`,
      `Products kept (both stores): ${productIds.length}`,
    ],
  };
}

/** After a real run: everything removed is gone and everything kept is still there. */
export async function verify(db: DbLike, steps: Step[], keep: KeepSet): Promise<string[]> {
  const problems: string[] = [];
  for (const step of steps.filter(s => s.kind === "delete")) {
    const left = await db.collection(step.collection).countDocuments(step.filter);
    if (left) problems.push(`${step.collection}: ${left} record(s) that should have been removed are still there`);
  }
  if ((await db.collection(name(Customer)).countDocuments({ _id: { $in: keep.customerIds } })) !== 1) problems.push("kept customer is missing");
  if ((await db.collection(name(Seller)).countDocuments({ _id: { $in: keep.sellerIds } })) !== keep.sellerIds.length) problems.push("a kept seller is missing");
  if ((await db.collection(name(Product)).countDocuments({ _id: { $in: keep.productIds } })) !== keep.productIds.length) problems.push("a kept product is missing");
  return problems;
}

function printResults(results: StepResult[], execute: boolean) {
  for (const { step, matched, changed } of results) {
    const verb = step.kind === "delete" ? (execute ? "removed" : "would remove") : (execute ? "updated" : "would update");
    const count = execute ? changed : matched;
    console.log(`  ${step.collection.padEnd(26)} ${verb.padEnd(13)} ${String(count).padStart(6)}   (${step.why})`);
  }
}

async function main() {
  dotenv.config();
  const args = process.argv.slice(2);
  const execute = args.includes("--execute");
  const confirmDb = args.find(arg => arg.startsWith("--confirm-db="))?.split("=")[1];
  const backupTaken = args.includes("--backup-taken");
  const keepCustomer = args.find(arg => arg.startsWith("--keep-customer="))?.split("=")[1] ?? "";
  const keepSeller = args.find(arg => arg.startsWith("--keep-seller="))?.split("=")[1] ?? "";
  if (!/^[0-9]{10}$/.test(keepCustomer) || !/^[0-9]{10}$/.test(keepSeller)) {
    throw new Error("Give the accounts to keep: --keep-customer=<10-digit phone> --keep-seller=<10-digit mobile>. Nothing was changed.");
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set.");

  await mongoose.connect(uri);
  const db = mongoose.connection.db!;
  const dbName = db.databaseName;
  console.log(`\nDatabase: ${dbName} on ${mongoose.connection.host}`);
  console.log(execute ? "MODE: EXECUTE (changes data)\n" : "MODE: PREVIEW (changes nothing)\n");

  if (execute && (confirmDb !== dbName || !backupTaken)) {
    throw new Error(`To run for real, add --backup-taken and --confirm-db=${dbName} (exactly this database name). Nothing was changed.`);
  }

  const { keep, labels } = await resolveKeep(keepCustomer, keepSeller);
  console.log("Keeping:");
  labels.forEach(label => console.log(`  - ${label}`));
  console.log(`  - All admin logins and all platform setup (${KEEP_UNTOUCHED.join(", ")})\n`);

  const steps = buildPlan(keep);
  const results = await runPlan(db as unknown as DbLike, steps, execute);
  console.log(execute ? "Done:" : "Plan:");
  printResults(results, execute);

  const known = new Set([...steps.map(s => s.collection), ...KEEP_UNTOUCHED]);
  const others = (await db.listCollections().toArray()).map(c => c.name).filter(n => !known.has(n) && !n.startsWith("system."));
  if (others.length) console.log(`\nNot touched (not part of the app's data model): ${others.join(", ")}`);

  if (!execute) {
    console.log(`\nNothing was changed. To run for real, after taking a backup, run the same command and add:\n  --execute --backup-taken --confirm-db=${dbName}\n`);
    return;
  }
  const problems = await verify(db as unknown as DbLike, steps, keep);
  if (problems.length) {
    console.error("\nCHECK FAILED:");
    problems.forEach(problem => console.error(`  - ${problem}`));
    process.exitCode = 1;
  } else {
    console.log("\nCheck passed: test data removed; kept accounts, products and setup are in place.\nRestart the server now.");
  }
}

if (require.main === module) {
  main()
    .catch(error => {
      console.error(`\nSTOPPED: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
