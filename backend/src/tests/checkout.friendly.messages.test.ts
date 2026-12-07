import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cannotDeliverItemsMessage, serviceabilityMessage } from "../services/checkoutService";

/** Checkout refusals tell the customer the real cause and what to do. */

const src = fs.readFileSync(path.join(__dirname, "..", "services", "checkoutService.ts"), "utf8");
const sellers = [{ _id: "s1", storeName: "भाग्यरत्न" }, { _id: "s2", storeName: "Fresh Mart" }];
const products = [{ seller: "s1", productName: "Money magnet Bracelet" }, { seller: "s2", productName: "Milk" }, { seller: "s2", productName: "Bread" }];
const route = (sellerId: string, serviceable: boolean, reason?: string, message?: string) =>
  ({ sellerId, serviceable, reason, message, estimatedPrice: null, distanceKm: null });
const verification = (routes: any[]) => ({ allServiceable: false, routes, routesKey: "k", verifiedAt: new Date(), expiresAt: new Date() }) as any;

test("items that cannot be delivered: named, with what to do", () => {
  assert.equal(cannotDeliverItemsMessage(["Money magnet Bracelet"]),
    'Sorry, "Money magnet Bracelet" can\'t be delivered right now. Please remove it to continue.');
  assert.equal(cannotDeliverItemsMessage(["Ring", "Chain"]), 'Sorry, "Ring" and "Chain" can\'t be delivered right now. Please remove them to continue.');
  assert.equal(cannotDeliverItemsMessage(["A", "B", "C", "D", "E"]), 'Sorry, "A", "B", "C" and 2 more can\'t be delivered right now. Please remove them to continue.');
  assert.equal(cannotDeliverItemsMessage(["Ring", "Ring"]), 'Sorry, "Ring" can\'t be delivered right now. Please remove it to continue.');
  assert.equal(cannotDeliverItemsMessage([]), "Some items in your cart can't be delivered right now. Please remove them to continue.");
});

test("delivery partner down or no answer: a retry message, never blamed on the address", () => {
  const down = "We couldn't confirm delivery right now. Please try again in a minute.";
  assert.equal(serviceabilityMessage(verification([route("s1", false, "PROVIDER_ERROR", "timeout")]), sellers, products), down);
  assert.equal(serviceabilityMessage(verification([route("s1", true), route("s2", false, "PROVIDER_ERROR")]), sellers, products), down);
  assert.equal(serviceabilityMessage(verification([]), sellers, products), down, "no routes checked");
});

test("customer address incomplete: says exactly what to add", () => {
  assert.equal(serviceabilityMessage(verification([route("s1", false, "MISSING_DATA", "Delivery pincode is missing or invalid.")]), sellers, products),
    "Please add a valid 6-digit pincode to your delivery address and try again.");
  assert.equal(serviceabilityMessage(verification([route("s1", false, "MISSING_DATA", "Delivery location is missing.")]), sellers, products),
    "Please pin your delivery location on the map and try again.");
});

test("store's own pickup location incomplete: the customer is told which items to remove", () => {
  assert.equal(serviceabilityMessage(verification([route("s1", false, "MISSING_DATA", "Seller pickup location is missing.")]), sellers, products),
    'Sorry, "Money magnet Bracelet" can\'t be delivered right now. Please remove it to continue.');
});

test("address really outside the delivery area: names the store and offers both ways out", () => {
  assert.equal(serviceabilityMessage(verification([route("s2", false, "NOT_SERVICEABLE", "Out of zone")]), sellers, products),
    "Fresh Mart can't deliver to this address. Try another address, or remove its items.");
  assert.equal(serviceabilityMessage(verification([route("s1", false, "NOT_SERVICEABLE"), route("s2", false, "NOT_SERVICEABLE")]), sellers, products),
    "भाग्यरत्न and Fresh Mart can't deliver to this address. Try another address, or remove their items.");
});

test("checkout uses these messages; every refusal check is unchanged", () => {
  assert.match(src, /orderError\(cannotDeliverItemsMessage\(blockedItems\), 409\);/);
  assert.match(src, /orderError\(serviceabilityMessage\(verification, sellers as any\[\], products as any\[\], paymentMethod\), 409\);/);
  assert.match(src, /if \(ineligible\.length\) \{/, "ineligible stores are still refused");
  assert.match(src, /Cash on delivery isn't available with our delivery partner right now\. Please pay online\./);
  assert.match(src, /isn't accepting orders right now\. Please remove its items to continue\./);
  assert.doesNotMatch(src, /inactive or expired subscription|Delivery is not available/, "no internal reasons or vague messages left");
});
