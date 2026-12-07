import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Seller from "../models/Seller";
import { pickupFieldsFromForm } from "../services/adloggs/adloggsAdminService";
import { getAdminStoreSettings, updateAdminStoreSettings } from "../modules/admin/controllers/adminSettingsController";

/** Admin Store Settings: delivery-partner pickup details (pincode, state, goods category). */

const response = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (body: any) => { res.body = body; return res; };
  return res;
};
/** Runs an Express handler and waits until it has answered (or failed). */
const run = (handler: any, body: any = {}) => new Promise<any>((resolve, reject) => {
  const res = response();
  const json = res.json;
  res.json = (payload: any) => { json(payload); resolve(res); return res; };
  handler({ body, query: {}, params: {} }, res, (error: any) => (error ? reject(error) : resolve(res)));
});
const adminStore = (extra: any = {}) => ({
  _id: new mongoose.Types.ObjectId(), sellerName: "Hello Local Admin", storeName: "Hello Local Admin Store",
  email: "admin-store@hellolocal.com", mobile: "9999999999", address: "Admin Store Headquarters", city: "Indore",
  location: { type: "Point", coordinates: [75.87, 22.71] }, serviceRadiusKm: 100, status: "Approved", ...extra,
});

test("form rules: blanks are skipped, filled values must be valid", () => {
  assert.deepEqual(pickupFieldsFromForm({}), { ok: true, set: {} });
  assert.deepEqual(pickupFieldsFromForm({ pickupPincode: "", pickupState: "  ", adloggsOrderCategory: "" }), { ok: true, set: {} });
  assert.deepEqual(pickupFieldsFromForm({ pickupPincode: " 452001 ", pickupState: " Madhya Pradesh ", adloggsOrderCategory: "Grocery" }),
    { ok: true, set: { pickupPincode: "452001", pickupState: "Madhya Pradesh", adloggsOrderCategory: "Grocery" } });
  assert.deepEqual(pickupFieldsFromForm({ adloggsOrderCategory: "Food and Beverage" }), { ok: true, set: { adloggsOrderCategory: "Food and Beverage" } });
  for (const pickupPincode of ["45200", "4520011", "052001", "45a001", 452001]) {
    assert.equal(pickupFieldsFromForm({ pickupPincode }).ok, false, String(pickupPincode));
  }
  assert.equal(pickupFieldsFromForm({ pickupState: "x".repeat(101) }).ok, false);
  assert.deepEqual(pickupFieldsFromForm({ adloggsOrderCategory: " Electronics " }), { ok: true, set: { adloggsOrderCategory: "Electronics" } }, "any category text");
  for (const adloggsOrderCategory of ["x", "y".repeat(61), "<i>Gold</i>"]) assert.equal(pickupFieldsFromForm({ adloggsOrderCategory }).ok, false, adloggsOrderCategory);
  assert.equal(pickupFieldsFromForm({ pickupState: { $ne: "" } }).ok, false, "objects are rejected");
});

test("GET returns the saved pickup details (empty strings when not set yet)", async t => {
  t.mock.method(Seller, "findOne", async () => adminStore({ pickupPincode: "452001", pickupState: "Madhya Pradesh", adloggsOrderCategory: "Grocery" }));
  t.mock.method(Seller, "updateOne", async () => ({ matchedCount: 1 }));
  const saved = (await run(getAdminStoreSettings)).body.data;
  assert.deepEqual([saved.pickupPincode, saved.pickupState, saved.adloggsOrderCategory], ["452001", "Madhya Pradesh", "Grocery"]);
  t.mock.restoreAll();
  t.mock.method(Seller, "findOne", async () => adminStore());
  t.mock.method(Seller, "updateOne", async () => ({ matchedCount: 1 }));
  const empty = (await run(getAdminStoreSettings)).body.data;
  assert.deepEqual([empty.pickupPincode, empty.pickupState, empty.adloggsOrderCategory], ["", "", ""]);
});

test("PUT saves valid pickup details together with the rest of the store settings", async t => {
  const store = adminStore();
  let update: any;
  t.mock.method(Seller, "findOne", async () => store);
  t.mock.method(Seller, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(Seller, "findByIdAndUpdate", async (_id: any, data: any) => { update = data; return { ...store, ...data }; });
  const res = await run(updateAdminStoreSettings, { storeName: "Hello Local Admin Store", address: "12 MG Road",
    pickupPincode: "452001", pickupState: "Madhya Pradesh", adloggsOrderCategory: "Grocery" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual([update.pickupPincode, update.pickupState, update.adloggsOrderCategory, update.address], ["452001", "Madhya Pradesh", "Grocery", "12 MG Road"]);
  assert.deepEqual([res.body.data.pickupPincode, res.body.data.pickupState, res.body.data.adloggsOrderCategory], ["452001", "Madhya Pradesh", "Grocery"]);
});

test("PUT leaves pickup details unchanged when the boxes are blank (old clients keep working)", async t => {
  const store = adminStore({ pickupPincode: "452001", pickupState: "Madhya Pradesh", adloggsOrderCategory: "Grocery" });
  let update: any;
  t.mock.method(Seller, "findOne", async () => store);
  t.mock.method(Seller, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(Seller, "findByIdAndUpdate", async (_id: any, data: any) => { update = data; return { ...store, ...data }; });
  await run(updateAdminStoreSettings, { storeName: "Renamed", pickupPincode: "", pickupState: "", adloggsOrderCategory: "" });
  assert.equal(update.storeName, "Renamed");
  for (const key of ["pickupPincode", "pickupState", "adloggsOrderCategory"]) assert.equal(key in update, false, key);
  await run(updateAdminStoreSettings, { storeName: "Renamed again" });
  assert.equal("pickupPincode" in update, false);
});

test("PUT rejects an invalid value before saving anything", async t => {
  t.mock.method(Seller, "findOne", async () => adminStore());
  t.mock.method(Seller, "updateOne", async () => ({ matchedCount: 1 }));
  const write = t.mock.method(Seller, "findByIdAndUpdate", async () => { throw new Error("must not save"); });
  const create = t.mock.method(Seller, "create", async () => { throw new Error("must not create"); });
  for (const bad of [{ pickupPincode: "123" }, { adloggsOrderCategory: "<b>x</b>" }, { pickupState: "x".repeat(101) }]) {
    const res = await run(updateAdminStoreSettings, { storeName: "Hello Local Admin Store", ...bad });
    assert.equal(res.statusCode, 400, JSON.stringify(bad));
    assert.equal(res.body.success, false);
  }
  assert.equal(write.mock.callCount(), 0);
  assert.equal(create.mock.callCount(), 0);
});

test("UI: Admin Store Settings shows and sends the three pickup fields", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", "modules", "admin", "pages", "AdminStoreSettings.tsx"), "utf8");
  assert.match(page, /Pickup details for delivery partner/);
  for (const key of ["pickupPincode: pickupPincode.trim()", "pickupState: pickupState.trim()", "adloggsOrderCategory: normalizeDeliveryCategory(adloggsOrderCategory) ?? \"\","]) assert.ok(page.includes(key), key);
  assert.match(page, /list="admin-store-delivery-categories"/, "free text with suggestions");
  assert.match(page, /DELIVERY_CATEGORY_SUGGESTIONS\.map/);
  assert.match(page, /const PINCODE_PATTERN = \/\^\[1-9\]\[0-9\]\{5\}\$\//);
});
