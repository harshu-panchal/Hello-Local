import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ADLOGGS_MAX_ORDER_WEIGHT_KG, shipmentWeightKg, formatWeight } from "../services/adloggs/adloggsPayload";
import { tooHeavyMessage } from "../services/checkoutService";

/** Adloggs live rejection (7 Dec 2026): "Order total weight cannot exceed 15 kg." */

const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");

test("limit and helpers", () => {
  assert.equal(ADLOGGS_MAX_ORDER_WEIGHT_KG, 15);
  assert.equal(shipmentWeightKg([{ unitWeightKg: 0.1, quantity: 3 }, { unitWeightKg: 2, quantity: 1 }]), 2.3);
  assert.equal(shipmentWeightKg([{ unitWeightKg: null, quantity: 1 }]), null);
  assert.equal(formatWeight(0.25), "250 g");
  assert.equal(formatWeight(16.04), "16 kg");
  assert.equal(formatWeight(100), "100 kg");
});

test("checkout: a store's items over 15 kg are refused before payment, with a friendly message", () => {
  const products = [
    { _id: "p1", seller: "s1", shippingWeightKg: 100 }, // the live mistake: grams typed as kg
    { _id: "p2", seller: "s2", shippingWeightKg: 5 },
    { _id: "p3", seller: "s2", shippingWeightKg: 0.5 },
  ];
  const sellers = [{ _id: "s1", storeName: "भाग्यरत्न" }, { _id: "s2", storeName: "Fresh Mart" }];
  assert.equal(tooHeavyMessage([{ productId: "p1", quantity: 1 }], products, sellers),
    "Your order is too heavy for delivery: about 100 kg from भाग्यरत्न, and the limit is 15 kg per store. Please reduce the quantity to continue.");
  assert.equal(tooHeavyMessage([{ product: { id: "p2" }, quantity: 3 }], products, sellers), null, "exactly 15 kg is allowed");
  assert.match(tooHeavyMessage([{ product: { _id: "p2" }, quantity: 3 }, { productId: "p3", quantity: 1 }], products, sellers)!, /about 15\.5 kg from Fresh Mart/);
  assert.equal(tooHeavyMessage([{ productId: "p2", quantity: 2 }, { productId: "p3", quantity: 4 }], products, sellers), null, "12 kg is fine");
  // Two stores, each under the limit: separate Adloggs orders, so allowed.
  assert.equal(tooHeavyMessage([{ productId: "p2", quantity: 2 }, { productId: "p3", quantity: 2 }], products, sellers), null);
  assert.equal(tooHeavyMessage([{ productId: "unknown", quantity: 99 }], products, sellers), null, "unknown products are handled elsewhere");
});

test("checkout runs the weight check after eligibility and before the delivery availability call", () => {
  const code = src("services/checkoutService.ts");
  const eligibility = code.indexOf("orderError(cannotDeliverItemsMessage(blockedItems), 409);");
  const weight = code.indexOf("if (tooHeavy) orderError(tooHeavy, 409);");
  const availability = code.indexOf("const verification = await checkCheckoutServiceability(");
  assert.ok(eligibility > 0 && weight > eligibility && availability > weight);
});

test("booking: an overweight shipment is stopped with a clear reason before anything is sent", () => {
  const payload = src("services/adloggs/adloggsPayload.ts");
  assert.match(payload, /if \(weightKg > ADLOGGS_MAX_ORDER_WEIGHT_KG\) \{/);
  assert.match(payload, /over Adloggs' \$\{ADLOGGS_MAX_ORDER_WEIGHT_KG\} kg limit per order\. Check the product weights are in kg \(0\.1 = 100 g\), not grams\./);
});

test("forms: kg hint and an over-15 kg warning on every weight field", () => {
  const util = fe("utils/shippingWeight.ts");
  assert.match(util, /export const DELIVERY_MAX_ORDER_WEIGHT_KG = 15;/);
  assert.match(util, /Did you mean grams\?/);
  for (const file of ["modules/seller/pages/SellerAddProduct.tsx", "modules/admin/pages/AdminAddProduct.tsx",
    "modules/seller/components/MasterCatalogueModal.tsx", "modules/admin/pages/deliveryPartner/FixDataDialogs.tsx"]) {
    assert.match(fe(file), /shippingWeightWarning\(/, file);
  }
  for (const file of ["modules/seller/pages/SellerAddProduct.tsx", "modules/admin/pages/AdminAddProduct.tsx"]) {
    assert.match(fe(file), /\{SHIPPING_WEIGHT_HINT\}/, file);
  }
});
