import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { buildPlan, runPlan, verify, KEEP_UNTOUCHED, type DbLike, type KeepSet } from "../scripts/resetToProductionBaseline";

/** One-time go-live cleanup: runs the real plan against an in-memory database. */

const oid = () => new mongoose.Types.ObjectId();
const s = (v: any) => (v instanceof mongoose.Types.ObjectId ? String(v) : v);
const has = (list: any[], value: any) => list.map(s).includes(s(value));

function matchValue(value: any, cond: any): boolean {
  if (cond && typeof cond === "object" && !(cond instanceof mongoose.Types.ObjectId) && !Array.isArray(cond)) {
    return Object.entries(cond).every(([op, arg]: [string, any]) => {
      if (op === "$nin") return Array.isArray(value) ? value.every(v => !has(arg, v)) : !has(arg, value);
      if (op === "$in") return Array.isArray(value) ? value.some(v => has(arg, v)) : has(arg, value);
      if (op === "$ne") return s(value) !== s(arg);
      if (op === "$elemMatch") return Array.isArray(value) && value.some(v => matchValue(v, arg));
      throw new Error(`unsupported ${op}`);
    });
  }
  return s(value) === s(cond);
}
const matches = (doc: any, filter: any): boolean => Object.entries(filter).every(([key, cond]: [string, any]) =>
  key === "$or" ? cond.some((f: any) => matches(doc, f)) : matchValue(doc[key], cond));

function fakeDb(data: Record<string, any[]>): DbLike {
  return {
    collection(name: string) {
      const rows = () => data[name] ?? [];
      return {
        countDocuments: async (filter: any) => rows().filter(d => matches(d, filter)).length,
        deleteMany: async (filter: any) => { if (!data[name]) return { deletedCount: 0 }; const before = data[name].length; data[name] = data[name].filter(d => !matches(d, filter)); return { deletedCount: before - data[name].length }; },
        updateMany: async (filter: any, update: any) => {
          let modified = 0;
          for (const doc of rows().filter(d => matches(d, filter))) {
            const before = JSON.stringify(doc);
            for (const [key, value] of Object.entries(update.$set ?? {})) {
              const [a, b] = key.split(".");
              if (b) doc[a] = { ...(doc[a] ?? {}), [b]: value }; else doc[key] = value;
            }
            for (const [key, cond] of Object.entries(update.$pull ?? {})) doc[key] = (doc[key] ?? []).filter((v: any) => !matchValue(v, cond));
            if (JSON.stringify(doc) !== before) modified++;
          }
          return { modifiedCount: modified };
        },
      };
    },
  };
}

function scenario() {
  const keptCustomer = oid(), otherCustomer = oid();
  const keptSeller = oid(), adminStore = oid(), otherSeller = oid();
  const p1 = oid(), p2 = oid(), pGone = oid();
  const category = oid();
  const data: Record<string, any[]> = {
    customers: [
      { _id: keptCustomer, phone: "9000000001", totalOrders: 9, totalSpent: 900, walletAmount: 50, donationStats: { totalDonated: 10 } },
      { _id: otherCustomer, phone: "9000000002", totalOrders: 1 },
    ],
    addresses: [{ _id: oid(), customer: keptCustomer }, { _id: oid(), customer: otherCustomer }],
    sellers: [{ _id: keptSeller, mobile: "9000000003", balance: 500 }, { _id: adminStore, mobile: "9999999999", balance: 20 }, { _id: otherSeller, balance: 126 }],
    products: [{ _id: p1, seller: keptSeller, rating: 4.5, reviewsCount: 3 }, { _id: p2, seller: adminStore, rating: 5, reviewsCount: 1 }, { _id: pGone, seller: otherSeller }],
    inventories: [{ _id: oid(), seller: keptSeller, product: p1 }, { _id: oid(), seller: otherSeller, product: pGone }],
    suppliers: [{ _id: oid(), seller: keptSeller }, { _id: oid(), seller: otherSeller }],
    subscriptionpayments: [{ _id: oid(), sellerId: keptSeller }, { _id: oid(), sellerId: otherSeller }],
    orders: [{ _id: oid(), customer: keptCustomer }, { _id: oid(), customer: otherCustomer }],
    orderitems: [{ _id: oid() }], payments: [{ _id: oid() }], commissions: [{ _id: oid() }], wallettransactions: [{ _id: oid() }],
    deliveries: [{ _id: oid(), mobile: "9755620716" }], shipments: [{ _id: oid() }], notifications: [{ _id: oid() }],
    carts: [{ _id: oid(), customer: keptCustomer }], wishlists: [{ _id: oid(), customer: keptCustomer, products: [p1] }],
    reviews: [{ _id: oid(), product: p1 }], billcounters: [{ _id: "posBill:x:2026" }],
    homesections: [{ _id: oid(), products: [p1, pGone] }, { _id: oid(), products: [] }],
    promostrips: [{ _id: oid(), featuredProducts: [pGone, p2] }],
    shops: [{ _id: oid(), products: [pGone] }],
    lowestpricesproducts: [{ _id: oid(), product: p1 }, { _id: oid(), product: pGone }],
    coupons: [{ _id: oid(), usageCount: 7, applicableIds: [category, pGone, otherSeller, p1] }, { _id: oid(), usageCount: 0, applicableIds: [category] }],
    platformwallets: [{ _id: oid(), totalPlatformEarning: 99, currentPlatformBalance: 50, totalAdminEarning: 1, pendingFromDeliveryBoy: 2, sellerPendingPayouts: 3, deliveryBoyPendingPayouts: 4 }],
    categories: [{ _id: category, name: "Grocery" }], admins: [{ _id: oid() }, { _id: oid() }], revokedtokens: [{ _id: oid() }],
    taxes: [{ _id: oid() }], subscriptionplans: [{ _id: oid() }], appsettings: [{ _id: oid() }],
  };
  const keep: KeepSet = {
    customerIds: [keptCustomer], sellerIds: [keptSeller, adminStore], productIds: [p1, p2],
    removedProductIds: [pGone], removedSellerIds: [otherSeller],
  };
  return { data, keep, ids: { keptCustomer, keptSeller, adminStore, p1, p2, category } };
}

test("preview changes nothing and reports what would happen", async () => {
  const { data, keep } = scenario();
  const before = JSON.stringify(data);
  const results = await runPlan(fakeDb(data), buildPlan(keep), false);
  assert.equal(JSON.stringify(data), before);
  const row = (collection: string, why?: RegExp) => results.find(r => r.step.collection === collection && (!why || why.test(r.step.why)))!;
  assert.equal(row("customers", /test customers/).matched, 1);
  assert.equal(row("sellers", /test sellers/).matched, 1);
  assert.equal(row("products", /removed sellers/).matched, 1);
  assert.equal(row("orders").matched, 2);
  assert.ok(results.every(r => r.changed === 0));
});

test("run: removes test data, keeps the 3 accounts, their products, admins and setup; resets totals", async () => {
  const { data, keep, ids } = scenario();
  const db = fakeDb(data);
  const steps = buildPlan(keep);
  await runPlan(db, steps, true);

  assert.deepEqual(data.customers.map(c => String(c._id)), [String(ids.keptCustomer)]);
  assert.deepEqual(data.addresses.map(a => String(a.customer)), [String(ids.keptCustomer)], "kept customer's address stays");
  assert.deepEqual(data.sellers.map(x => String(x._id)).sort(), [String(ids.keptSeller), String(ids.adminStore)].sort());
  assert.deepEqual(data.products.map(p => String(p._id)).sort(), [String(ids.p1), String(ids.p2)].sort());
  assert.equal(data.inventories.length, 1);
  assert.equal(data.suppliers.length, 1);
  assert.deepEqual(data.subscriptionpayments.map(p => String(p.sellerId)), [String(ids.keptSeller)]);
  for (const gone of ["orders", "orderitems", "payments", "commissions", "wallettransactions", "deliveries", "shipments", "notifications", "carts", "wishlists", "reviews", "billcounters"]) {
    assert.equal(data[gone].length, 0, gone);
  }

  const customer = data.customers[0];
  assert.deepEqual([customer.totalOrders, customer.totalSpent, customer.walletAmount, customer.donationStats.totalDonated], [0, 0, 0, 0]);
  assert.ok(data.sellers.every(x => x.balance === 0));
  assert.ok(data.products.every(p => p.rating === 0 && p.reviewsCount === 0));
  assert.deepEqual(data.homesections[0].products.map(String), [String(ids.p1)]);
  assert.deepEqual(data.promostrips[0].featuredProducts.map(String), [String(ids.p2)]);
  assert.deepEqual(data.shops[0].products, []);
  assert.deepEqual(data.lowestpricesproducts.map(l => String(l.product)), [String(ids.p1)]);
  assert.deepEqual(data.coupons[0].applicableIds.map(String), [String(ids.category), String(ids.p1)], "category and kept product targets stay");
  assert.ok(data.coupons.every(c => c.usageCount === 0));
  assert.equal(data.coupons.length, 2, "coupons kept");
  const wallet = data.platformwallets[0];
  assert.deepEqual(Object.values(wallet).slice(1), [0, 0, 0, 0, 0, 0]);
  for (const kept of ["categories", "admins", "revokedtokens", "taxes", "subscriptionplans", "appsettings"]) assert.ok(data[kept].length > 0, kept);
  assert.equal(data.admins.length, 2, "all admins kept");

  assert.deepEqual(await verify(db, steps, keep), []);
  const again = await runPlan(db, buildPlan(keep), true);
  assert.ok(again.every(r => r.changed === 0), "re-running changes nothing");
});

test("verify reports anything left behind or missing", async () => {
  const { data, keep } = scenario();
  const db = fakeDb(data);
  const problems = await verify(db, buildPlan(keep), keep);
  assert.ok(problems.some(p => /orders: 2/.test(p)));
  data.products = [];
  assert.ok((await verify(db, buildPlan(keep), keep)).includes("a kept product is missing"));
});

test("every data type in the app is either cleaned or deliberately kept", () => {
  const dir = path.join(__dirname, "..", "models");
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "resetToProductionBaseline.ts"), "utf8");
  const models = fs.readdirSync(dir).filter(f => f.endsWith(".ts")).map(f => f.replace(/\.ts$/, ""));
  const missing = models.filter(model => !new RegExp(`import ${model} from "\\.\\./models/${model}";`).test(script));
  assert.deepEqual(missing, [], "every model is imported and handled");
  for (const kept of ["admins", "roles", "settingauditlogs", "revokedtokens", "appsettings", "categories", "subcategories", "headercategories", "brands", "taxes", "subscriptionplans", "faqs", "policies", "paymentmethods", "shopads", "bestsellercards"]) {
    assert.ok(KEEP_UNTOUCHED.includes(kept), kept);
  }
  const empty = { customerIds: [], sellerIds: [], productIds: [], removedProductIds: [], removedSellerIds: [] };
  for (const lock of ["orderoperationlocks", "orderfinanceleases", "adschedulelocks"]) {
    assert.ok(buildPlan(empty).some(step => step.collection === lock && step.kind === "delete"), lock);
  }
  const touched = new Set(buildPlan({ customerIds: [], sellerIds: [], productIds: [], removedProductIds: [], removedSellerIds: [] }).map(step => step.collection));
  for (const kept of KEEP_UNTOUCHED) assert.equal(touched.has(kept), false, `${kept} is never touched`);
});

test("safety: preview by default; real run needs the exact database name and a backup flag; keep accounts must match exactly one", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "resetToProductionBaseline.ts"), "utf8");
  assert.match(script, /const execute = args\.includes\("--execute"\);/);
  assert.match(script, /if \(execute && \(confirmDb !== dbName \|\| !backupTaken\)\)/);
  assert.match(script, /expected exactly 1 record/);
  assert.match(script, /--keep-customer=<10-digit phone> --keep-seller=<10-digit mobile>\. Nothing was changed\./, "keep accounts are required inputs");
  assert.doesNotMatch(script, /\b[6-9][0-9]{9}\b/, "no account number is written into the code");
  assert.match(script, /if \(require\.main === module\)/, "importing never runs it");
  assert.doesNotMatch(script, /console\.log\([^)]*uri/i, "the connection string is never printed");
});
