import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Seller from "../models/Seller";
import {
  hasActiveSubscription, sellingSellerClause, findAdminStore, ensurePlatformStoreFlag,
} from "../utils/platformStore";
import { updateSeller } from "../modules/seller/controllers/sellerController";

/** Hello Local's own admin store never needs a subscription; every other seller still does. */

const NOW = new Date("2026-12-05T10:00:00Z");
const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");
const active = { status: "active", endDate: new Date("2026-12-31") };
const expired = { status: "active", endDate: new Date("2026-12-04") };

test("rule: active subscription OR Hello Local's own store", () => {
  assert.equal(hasActiveSubscription({ subscription: active }, NOW), true);
  assert.equal(hasActiveSubscription({ subscription: expired }, NOW), false, "grace period ended on 4 Dec");
  assert.equal(hasActiveSubscription({ subscription: { status: "expired", endDate: new Date("2027-01-01") } }, NOW), false);
  assert.equal(hasActiveSubscription({}, NOW), false);
  assert.equal(hasActiveSubscription(null, NOW), false);
  assert.equal(hasActiveSubscription({ isPlatformStore: true, subscription: expired }, NOW), true);
  assert.equal(hasActiveSubscription({ isPlatformStore: true }, NOW), true);
  assert.equal(hasActiveSubscription({ isPlatformStore: "true", subscription: expired }, NOW), false, "only the real boolean counts");
});

test("database clause means the same thing", () => {
  assert.deepEqual(sellingSellerClause(NOW), {
    $or: [{ "subscription.status": "active", "subscription.endDate": { $gte: NOW } }, { isPlatformStore: true }],
  });
});

test("every customer listing, store/product page and checkout use the shared rule", () => {
  const listings: Array<[string, number]> = [
    ["utils/locationHelper.ts", 1],
    ["modules/customer/controllers/customerHomeController.ts", 2],
    ["modules/customer/controllers/customerHomemadeController.ts", 2],
    ["modules/customer/controllers/customerProductController.ts", 1],
  ];
  for (const [file, count] of listings) {
    const code = src(file);
    assert.equal((code.match(/\$and: \[sellingSellerClause\(\)\]/g) || []).length, count, file);
    assert.doesNotMatch(code, /"subscription\.endDate": \{ \$gte: new Date\(\) \}/, `${file}: no old subscription-only filter left`);
  }
  for (const file of ["modules/customer/controllers/customerHomeController.ts", "modules/customer/controllers/customerProductController.ts", "services/checkoutService.ts",
    "modules/seller/controllers/productController.ts", "modules/seller/controllers/sellerBulkProductController.ts", "modules/seller/controllers/sellerMasterCatalogController.ts"]) {
    const code = src(file);
    assert.match(code, /hasActiveSubscription\((seller|sellerObj)\)/, file);
    assert.doesNotMatch(code, /sub\.status === ['"]active['"] && sub\.endDate/, `${file}: no old inline check left`);
  }
  assert.match(src("modules/customer/controllers/customerProductController.ts"), /status subscription isPlatformStore"/, "flag is loaded with the product's seller");
  for (const file of ["modules/seller/controllers/productController.ts", "modules/seller/controllers/sellerBulkProductController.ts", "modules/seller/controllers/sellerMasterCatalogController.ts"]) {
    assert.match(src(file), /\.select\("status subscription isPlatformStore"\)/, file);
  }
  assert.match(src("services/checkoutService.ts"), /is not currently accepting orders due to an inactive or expired subscription/, "other sellers are still blocked at checkout");
});

test("admin store lookup prefers the flag, then the old way; startup marks it once", async t => {
  const flagged = { _id: new mongoose.Types.ObjectId(), storeName: "Hello Local Admin Store", isPlatformStore: true };
  const calls: any[] = [];
  t.mock.method(Seller, "findOne", async (filter: any) => { calls.push(filter); return filter.isPlatformStore ? flagged : null; });
  assert.equal(await findAdminStore(), flagged);
  assert.deepEqual(calls, [{ isPlatformStore: true }]);

  t.mock.restoreAll();
  const legacy = { _id: new mongoose.Types.ObjectId(), storeName: "Hello Local Admin Store" };
  const seen: any[] = [];
  t.mock.method(Seller, "findOne", async (filter: any) => { seen.push(filter); return filter.isPlatformStore ? null : legacy; });
  const updates: any[] = [];
  t.mock.method(Seller, "updateOne", async (filter: any, update: any) => { updates.push([filter, update]); return {}; });
  await ensurePlatformStoreFlag();
  assert.deepEqual(seen[1], { $or: [{ email: "admin-store@hellolocal.com" }, { mobile: "9999999999" }, { category: "Admin" }] });
  assert.deepEqual(updates, [[{ _id: legacy._id }, { $set: { isPlatformStore: true } }]]);

  t.mock.restoreAll();
  t.mock.method(Seller, "findOne", async () => { throw new Error("db down"); });
  await ensurePlatformStoreFlag(); // never crashes startup
});

test("the flag cannot be set through the admin seller edit route or the seller's own profile", async t => {
  let update: any;
  t.mock.method(Seller, "findByIdAndUpdate", (_id: any, data: any) => { update = data; return { select: async () => ({ _id }) }; });
  const res: any = { status() { return this; }, json() { return this; } };
  await (updateSeller as any)({ params: { id: String(new mongoose.Types.ObjectId()) }, body: { storeName: "X", isPlatformStore: true } }, res, () => undefined);
  assert.equal(update.storeName, "X");
  assert.equal("isPlatformStore" in update, false);
  const profile = src("modules/seller/controllers/sellerAuthController.ts");
  const allow = profile.slice(profile.indexOf("const allowedFields = ["), profile.indexOf("];", profile.indexOf("const allowedFields = [")));
  assert.doesNotMatch(allow, /isPlatformStore/);
});

test("admin store settings and startup use the flag", () => {
  const settings = src("modules/admin/controllers/adminSettingsController.ts");
  assert.equal((settings.match(/await findAdminStore\(\)/g) || []).length, 2);
  assert.equal((settings.match(/isPlatformStore: true,/g) || []).length, 2, "created with the flag");
  assert.match(settings, /const updateData: any = \{ isPlatformStore: true \};/);
  const server = src("server.ts");
  assert.ok(server.indexOf("await ensurePlatformStoreFlag();") > server.indexOf("await ensureSubscriptionHealth();"));
});

test("Manage Seller: commission column, CSV field and edit box are gone; nothing else removed", () => {
  const page = fe("modules/admin/pages/AdminManageSellerList.tsx");
  assert.doesNotMatch(page, /Comm \(%\)/);
  assert.doesNotMatch(page, /Platform Commission \(%\)/);
  assert.doesNotMatch(page, /handleUpdateCommission|setNewCommission|commission\.toFixed/);
  assert.doesNotMatch(page, /"Commission \(%\)"/);
  for (const kept of ["<span>Balance</span>", ">Categories</th>", ">Subscription</th>", "<span>Status</span>", ">Actions</th>", "Store Physical Location"]) {
    assert.ok(page.includes(kept), kept);
  }
  const headers = (page.match(/<th[\s>]/g) || []).length;
  assert.equal(headers, 9);
  assert.equal((page.match(/colSpan=\{9\}/g) || []).length, 2, "empty/error rows span all 9 columns");
});
