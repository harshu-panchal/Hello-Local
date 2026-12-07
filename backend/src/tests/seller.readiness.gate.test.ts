import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Seller from "../models/Seller";
import Product from "../models/Product";
import Inventory from "../models/Inventory";
import { missingPickupDetails } from "../services/adloggs/adloggsPayload";
import {
  SHIPPING_WEIGHT_REQUIRED_MESSAGE, PICKUP_DETAILS_TO_PUBLISH_MESSAGE, SAVED_HIDDEN_NOTE, approvalBlockedMessage, wantsPublish,
} from "../services/sellerReadinessService";
import * as sellerProducts from "../modules/seller/controllers/productController";
import * as adminProducts from "../modules/admin/controllers/adminProductController";
import { updateSeller } from "../modules/seller/controllers/sellerController";

/** Stop bad data at the source: weights required, pickup details before going live. */

const oid = () => new mongoose.Types.ObjectId();
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");
const READY = { pickupPincode: "452001", pickupState: "Madhya Pradesh", adloggsOrderCategory: "Jewellery & Accessories" };

/** A mongoose-query look-alike: awaitable and chainable. */
const q = (value: any) => {
  const query: any = { select: () => query, lean: () => query, populate: () => query, sort: () => query,
    then: (resolve: any, reject: any) => Promise.resolve(value).then(resolve, reject) };
  return query;
};
const invoke = (handler: any, req: any) => new Promise<any>((resolve, reject) => {
  const res: any = { statusCode: 200, status(code: number) { this.statusCode = code; return this; }, json(body: any) { resolve({ status: this.statusCode, body }); return this; } };
  handler({ params: {}, query: {}, ...req }, res, (error: any) => (error ? reject(error) : resolve({ status: res.statusCode })));
});
const approvedSeller = (extra: any = {}) => ({ _id: oid(), status: "Approved", subscription: { status: "active", endDate: new Date(Date.now() + 86400000) }, ...extra });
const productBody = (extra: any = {}) => ({ productName: "Money magnet Bracelet", category: String(oid()), price: 1200, discPrice: 1200, stock: 5,
  variations: [{ title: "Default", price: 1200, discPrice: 1200, stock: 5 }], ...extra });

test("pickup readiness rule: pincode, state and goods category are all needed", () => {
  assert.deepEqual(missingPickupDetails(READY), []);
  assert.deepEqual(missingPickupDetails({}), ["pickup pincode", "pickup state", "what the store sells (goods category)"]);
  assert.deepEqual(missingPickupDetails({ ...READY, pickupPincode: "45200" }), ["pickup pincode"]);
  assert.deepEqual(missingPickupDetails({ ...READY, pickupState: "  " }), ["pickup state"]);
  assert.deepEqual(missingPickupDetails({ ...READY, adloggsOrderCategory: "<b>" }), ["what the store sells (goods category)"]);
  assert.deepEqual(missingPickupDetails(null), ["pickup pincode", "pickup state", "what the store sells (goods category)"]);
  assert.match(approvalBlockedMessage(["pickup state"]), /can't be approved yet: it has no pickup state/);
  assert.deepEqual([true, "true", false, "false", undefined, 1].map(wantsPublish), [true, true, false, false, false, false]);
});

test("seller create: weight required; a store without pickup details gets the product saved hidden", async t => {
  let seller: any = approvedSeller();
  const created: any[] = [];
  t.mock.method(Seller, "findById", () => q(seller));
  t.mock.method(Product, "create", async (data: any) => { created.push(data); return { _id: oid(), ...data }; });
  const user = () => ({ userId: String(seller._id) });

  const noWeight = await invoke(sellerProducts.createProduct, { user: user(), body: productBody({ publish: true }) });
  assert.deepEqual([noWeight.status, noWeight.body.message], [400, SHIPPING_WEIGHT_REQUIRED_MESSAGE]);
  assert.equal(created.length, 0, "nothing saved without a weight");

  const hidden = await invoke(sellerProducts.createProduct, { user: user(), body: productBody({ shippingWeightKg: 0.1, publish: true }) });
  assert.equal(hidden.status, 201);
  assert.equal(created.at(-1).publish, false, "kept hidden: store has no pickup details");
  assert.equal(hidden.body.savedHidden, true);
  assert.equal(hidden.body.message, `Product created. ${SAVED_HIDDEN_NOTE}`);

  seller = approvedSeller(READY);
  const live = await invoke(sellerProducts.createProduct, { user: user(), body: productBody({ shippingWeightKg: 0.1, publish: true }) });
  assert.equal(live.status, 201);
  assert.equal(created.at(-1).publish, true, "published once the store is ready");
  assert.equal(live.body.savedHidden, undefined);
  assert.equal(live.body.message, "Product created successfully");
});

test("seller edit: a blank weight never removes the saved one; hidden products stay hidden until the store is ready; live ones are untouched", async t => {
  let seller: any = approvedSeller();
  t.mock.method(Seller, "findById", () => q(seller));
  const makeProduct = (publish: boolean) => {
    const product: any = { _id: oid(), seller: seller._id, publish, shippingWeightKg: 0.4, __v: 0, markModified() {}, save: async () => product };
    return product;
  };
  let product = makeProduct(false);
  t.mock.method(Product, "findOne", () => product);
  t.mock.method(Product, "findById", () => q(product));
  const edit = (body: any) => invoke(sellerProducts.updateProduct, { user: { userId: String(seller._id) }, params: { id: String(product._id) }, body });

  const kept = await edit({ productName: "Renamed", publish: true, shippingWeightKg: "" });
  assert.equal(kept.status, 200);
  assert.equal(product.productName, "Renamed", "the edit itself is saved");
  assert.equal(product.publish, false, "still hidden");
  assert.equal(product.shippingWeightKg, 0.4, "blank weight keeps the saved weight");
  assert.equal(kept.body.savedHidden, true);

  product = makeProduct(true); // already live before the rule
  const live = await edit({ productName: "Still live", publish: true });
  assert.equal(product.publish, true, "existing live products are not unpublished");
  assert.equal(live.body.savedHidden, undefined);

  seller = approvedSeller(READY);
  product = makeProduct(false);
  await edit({ publish: true });
  assert.equal(product.publish, true, "publishes once the store is ready");
});

test("publish switch: refused for a hidden product while the store has no pickup details", async t => {
  let seller: any = approvedSeller();
  t.mock.method(Seller, "findById", () => q(seller));
  const hidden = { _id: oid(), publish: false };
  const updates: any[] = [];
  t.mock.method(Product, "findOne", () => q(hidden));
  t.mock.method(Product, "findOneAndUpdate", async (_f: any, update: any) => { updates.push(update); return { ...hidden, ...update }; });
  const toggle = (body: any) => invoke(sellerProducts.updateProductStatus, { user: { userId: String(seller._id) }, params: { id: String(hidden._id) }, body });

  const refused = await toggle({ publish: true });
  assert.deepEqual([refused.status, refused.body.message], [409, PICKUP_DETAILS_TO_PUBLISH_MESSAGE]);
  assert.equal(updates.length, 0);
  assert.equal((await toggle({ publish: false })).status, 200, "unpublishing is always allowed");
  assert.equal((await toggle({ popular: true })).status, 200, "other switches are unaffected");
  seller = approvedSeller(READY);
  assert.equal((await toggle({ publish: true })).status, 200);
});

test("admin create / update / import: weight required, unready stores keep products hidden, moving a live product checks the new store", async t => {
  const stores = new Map<string, any>();
  const unready = approvedSeller(), ready = approvedSeller(READY);
  stores.set(String(unready._id), unready).set(String(ready._id), ready);
  t.mock.method(Seller, "findById", (id: any) => q(stores.get(String(id)) ?? null));
  const created: any[] = [];
  t.mock.method(Product, "create", async (data: any) => { created.push(data); return { _id: oid(), ...data }; });
  t.mock.method(Inventory, "create", async (data: any) => data);

  const noWeight = await invoke(adminProducts.createProduct, { body: productBody({ seller: String(ready._id) }), user: {} });
  assert.deepEqual([noWeight.status, noWeight.body.message], [400, SHIPPING_WEIGHT_REQUIRED_MESSAGE]);
  const hidden = await invoke(adminProducts.createProduct, { body: productBody({ seller: String(unready._id), shippingWeightKg: 1 }), user: {} });
  assert.equal(hidden.status, 201);
  assert.equal(created.at(-1).publish, false);
  assert.equal(hidden.body.savedHidden, true);
  const live = await invoke(adminProducts.createProduct, { body: productBody({ seller: String(ready._id), shippingWeightKg: 1 }), user: {} });
  assert.equal(created.at(-1).publish, true);
  assert.equal(live.body.savedHidden, undefined);

  const imported = await invoke(adminProducts.bulkImportProducts, { body: { products: [
    productBody({ seller: String(unready._id), shippingWeightKg: 1 }), productBody({ seller: String(ready._id) }),
  ] } });
  const results = imported.body.data ?? imported.body;
  assert.equal(results.success, 1);
  assert.equal(results.errors[0].error, SHIPPING_WEIGHT_REQUIRED_MESSAGE);
  assert.equal(created.at(-1).publish, false, "imported into an unready store = hidden");

  // Update: moving a LIVE product to an unready store keeps it hidden; staying in a ready store is untouched.
  const product: any = { _id: oid(), seller: ready._id, publish: true, shippingWeightKg: 2, __v: 0, save: async () => product, populate: async () => product };
  t.mock.method(Product, "findById", async () => product);
  const moved = await invoke(adminProducts.updateProduct, { params: { id: String(product._id) }, body: { seller: String(unready._id) } });
  assert.equal(moved.status, 200);
  assert.equal(product.publish, false);
  assert.equal(moved.body.savedHidden, true);
  const blankWeight = await invoke(adminProducts.updateProduct, { params: { id: String(product._id) }, body: { shippingWeightKg: "" } });
  assert.equal(blankWeight.status, 200);
  assert.equal(product.shippingWeightKg, 2, "a blank weight never removes the saved one");
});

test("admin seller edit route: approving needs pickup details (details sent in the same request count)", async t => {
  const pending = { _id: oid(), status: "Pending" };
  const updates: any[] = [];
  t.mock.method(Seller, "findById", () => q(pending));
  t.mock.method(Seller, "findByIdAndUpdate", (_id: any, data: any) => { updates.push(data); return q({ ...pending, ...data }); });

  const refused = await invoke(updateSeller, { params: { id: String(pending._id) }, body: { status: "Approved" } });
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /can't be approved yet/);
  assert.equal(updates.length, 0, "nothing changed");

  const ok = await invoke(updateSeller, { params: { id: String(pending._id) }, body: { status: "Approved", ...READY } });
  assert.equal(ok.status, 200);
  assert.equal(updates.length, 1);
  const other = await invoke(updateSeller, { params: { id: String(pending._id) }, body: { storeName: "Renamed" } });
  assert.equal(other.status, 200, "other edits are unaffected");
});

test("screens: seller banner, required weight everywhere, hidden notes shown", () => {
  const layout = fe("modules/seller/components/SellerLayout.tsx");
  assert.match(layout, /Add your pickup details so customers can order\./);
  assert.match(layout, /navigate\('\/seller\/account-settings\?tab=location'\)/);
  assert.match(layout, /window\.addEventListener\(PICKUP_DETAILS_SAVED_EVENT, refresh\)/);
  assert.match(fe("modules/seller/components/SellerPickupDetailsCard.tsx"), /window\.dispatchEvent\(new Event\(PICKUP_DETAILS_SAVED_EVENT\)\)/);
  assert.match(fe("modules/seller/pages/SellerAccountSettings.tsx"), /get\('tab'\) === 'location'/);
  const util = fe("utils/deliveryCategory.ts");
  assert.match(util, /export function missingPickupDetails/);
  for (const file of ["modules/seller/pages/SellerAddProduct.tsx", "modules/admin/pages/AdminAddProduct.tsx"]) {
    assert.match(fe(file), /const savedHidden = Boolean\(\(response as any\)\.savedHidden\);/, file);
  }
  assert.match(fe("modules/seller/components/MasterCatalogueModal.tsx"), /\(res as any\)\.savedHidden/);
  assert.match(fe("modules/seller/components/SellerBulkProductModal.tsx"), /result\.hiddenCount/);
  assert.match(fe("modules/seller/components/SellerBulkProductModal.tsx"), /column is required for new products/);
});
