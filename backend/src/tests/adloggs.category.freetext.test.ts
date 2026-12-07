import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeAdloggsCategory, ADLOGGS_CATEGORY_SUGGESTIONS, adloggsIneligibleStores } from "../services/adloggs/adloggsPayload";
import Seller from "../models/Seller";

/** Goods category is free text: Adloggs confirmed order_category accepts any text. */

const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");

test("any plain category text is accepted and tidied; unusable text is refused", () => {
  for (const [input, expected] of [
    ["Grocery", "Grocery"], ["Food and Beverage", "Food and Beverage"], ["Jewellery & Accessories", "Jewellery & Accessories"],
    ["  Money   magnet  bracelets ", "Money magnet bracelets"], ["आभूषण", "आभूषण"], ["AB", "AB"], ["x".repeat(60), "x".repeat(60)],
  ]) assert.equal(normalizeAdloggsCategory(input), expected, input);
  for (const bad of ["", "   ", "x", "x".repeat(61), "<b>Gold</b>", "Gold\nRings", "Tab\there", 7, null, undefined, { $ne: "" }, ["Grocery"]]) {
    assert.equal(normalizeAdloggsCategory(bad), null, JSON.stringify(bad));
  }
  assert.ok(ADLOGGS_CATEGORY_SUGGESTIONS.includes("Grocery") && ADLOGGS_CATEGORY_SUGGESTIONS.includes("Jewellery & Accessories"));
});

test("checkout eligibility: a jewellery store with full pickup data and weights is eligible", () => {
  const store = { _id: "s1", storeName: "भाग्यरत्न", pickupPincode: "452001", pickupState: "Madhya Pradesh", adloggsOrderCategory: "Jewellery & Accessories" };
  assert.deepEqual(adloggsIneligibleStores([store], [{ seller: "s1", shippingWeightKg: 0.1 }]), []);
  assert.deepEqual(adloggsIneligibleStores([{ ...store, adloggsOrderCategory: undefined }], [{ seller: "s1", shippingWeightKg: 0.1 }]), ["भाग्यरत्न"]);
  assert.deepEqual(adloggsIneligibleStores([store], [{ seller: "s1", shippingWeightKg: null }]), ["भाग्यरत्न"], "weight still required");
});

test("the database allows any category up to 60 characters (no fixed list)", () => {
  const path = (Seller.schema as any).path("adloggsOrderCategory");
  assert.equal(path.enumValues?.length ?? 0, 0, "no enum");
  assert.equal(path.options.maxlength[0], 60);
  assert.equal(path.options.trim, true);
});

test("the booking sends the stored category as-is; the API type is free text", () => {
  assert.match(src("services/adloggs/adloggsPayload.ts"), /const category = normalizeAdloggsCategory\(s\.adloggsOrderCategory\);/);
  assert.match(src("services/adloggs/adloggsPayload.ts"), /category: category!,/);
  assert.match(src("services/adloggs/adloggsTypes.ts"), /order_category: string;/);
  assert.doesNotMatch(src("services/adloggs/adloggsAdminService.ts"), /ADLOGGS_ORDER_CATEGORIES/);
});

test("screens: seller card, admin store settings and the Fix popup use free text with suggestions", () => {
  const util = fe("utils/deliveryCategory.ts");
  assert.match(util, /\/\[\\u0000-\\u001f\\u007f<>\]\//, "same refused characters as the server");
  assert.match(util, /text\.length >= 2 && text\.length <= DELIVERY_CATEGORY_MAX_LENGTH/);
  assert.match(util, /export const DELIVERY_CATEGORY_MAX_LENGTH = 60;/);

  const seller = fe("modules/seller/components/SellerPickupDetailsCard.tsx");
  assert.match(seller, /list="seller-delivery-categories"/);
  assert.match(seller, /adloggsOrderCategory: category!/);
  assert.doesNotMatch(seller, /<select/);

  const dialog = fe("modules/admin/pages/deliveryPartner/FixDataDialogs.tsx");
  assert.match(dialog, /list="dp-delivery-categories"/);
  assert.doesNotMatch(dialog, /const CATEGORIES = /);

  const store = fe("modules/admin/pages/AdminStoreSettings.tsx");
  assert.match(store, /list="admin-store-delivery-categories"/);
  assert.doesNotMatch(store, /<option value="Food and Beverage">/);
});
