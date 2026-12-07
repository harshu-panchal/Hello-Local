import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Shipment from "../models/Shipment";
import { isTemporarilyUnavailable, checkCheckoutServiceability } from "../services/adloggs/adloggsServiceability";
import { retryFailedBooking, TEMPORARY_UNAVAILABLE_RETRY_MS, TEMPORARY_UNAVAILABLE_MAX_ATTEMPTS } from "../services/adloggs/adloggsBookingService";
import { serviceabilityMessage } from "../services/checkoutService";

/**
 * Live (7 Dec 2026): for the same route Adloggs answered "currently_service_not_available"
 * and "available" seconds apart, mostly for COD. It is a passing state, handled as such.
 */

const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");
const route = { sellerId: "s1", pickupLat: 20.99, pickupLng: 75.56, pickupPincode: "425001", deliveryLat: 21.01, deliveryLng: 75.57, deliveryPincode: "425001", paymentType: "COD" as const };

test("recognises Adloggs' temporary answer only", () => {
  assert.equal(isTemporarilyUnavailable({ code: "currently_service_not_available", message: "x" }), true);
  assert.equal(isTemporarilyUnavailable({ code: null, message: "Currently service not available in the location" }), true);
  assert.equal(isTemporarilyUnavailable({ code: "out_of_zone", message: "Location not serviceable" }), false);
});

test("availability: a temporary 'no' is not cached, so the next check asks Adloggs again", async () => {
  let calls = 0;
  const answers = [
    { available: false, code: "currently_service_not_available", message: "Currently service not available in the location" },
    { available: true, etaToPickupMin: 1, distanceKm: 5, estimatedPrice: 81 },
  ];
  const client: any = { checkServiceAvailability: async () => answers[calls++] };
  const first = await checkCheckoutServiceability([{ ...route, pickupLat: 20.9901 }], { client });
  assert.equal(first.allServiceable, false);
  assert.equal(first.routes[0].temporary, true);
  const second = await checkCheckoutServiceability([{ ...route, pickupLat: 20.9901 }], { client });
  assert.equal(second.allServiceable, true, "asked again instead of reusing the cached 'no'");
  assert.equal(calls, 2);
});

test("checkout: temporary 'no' gets a try-again message (COD suggests paying online), never 'can't deliver to this address'", () => {
  const verification: any = { allServiceable: false, routesKey: "k", verifiedAt: new Date(), expiresAt: new Date(),
    routes: [{ sellerId: "s1", serviceable: false, reason: "NOT_SERVICEABLE", message: "Currently service not available in the location", temporary: true, estimatedPrice: null, distanceKm: null }] };
  const sellers = [{ _id: "s1", storeName: "भाग्यरत्न" }];
  assert.equal(serviceabilityMessage(verification, sellers, [], "COD"), "Cash on delivery isn't available right now. Please try again in a few minutes or pay online.");
  assert.equal(serviceabilityMessage(verification, sellers, [], "Online"), "Delivery isn't available right now. Please try again in a few minutes.");
  verification.routes[0].temporary = false;
  assert.match(serviceabilityMessage(verification, sellers, [], "COD"), /can't deliver to this address/, "a real coverage 'no' keeps its message");
  assert.match(src("services/checkoutService.ts"), /serviceabilityMessage\(verification, sellers as any\[\], products as any\[\], paymentMethod\)/);
});

test("booking: a temporary 'no' retries every 4 minutes for about two hours; other refusals keep their timing", () => {
  assert.equal(TEMPORARY_UNAVAILABLE_RETRY_MS, 4 * 60_000);
  assert.equal(TEMPORARY_UNAVAILABLE_MAX_ATTEMPTS, 30);
  const code = src("services/adloggs/adloggsBookingService.ts");
  assert.match(code, /if \(isTemporarilyUnavailable\(availability\)\) \{\s*return fail\(`No Adloggs rider available right now/);
  assert.match(code, /true, TEMPORARY_UNAVAILABLE_RETRY_MS, "UNSERVICEABLE", TEMPORARY_UNAVAILABLE_MAX_ATTEMPTS\);/);
  assert.match(code, /return fail\(`Route not serviceable: \$\{availability\.message\}`, true, 30 \* MINUTE, "UNSERVICEABLE"\);/, "real coverage gaps unchanged");
  assert.match(src("services/bookingIntentService.ts"), /maxAttempts\?: number/);
});

test("'Try again now' on a retrying booking just brings the next attempt forward, audited", async t => {
  const shipment = { _id: new mongoose.Types.ObjectId(), deliveryProvider: "ADDLOGS", status: "READY_FOR_PICKUP",
    bookingIntent: { state: "RETRYABLE_FAILURE", attempts: 3, lastError: "No Adloggs rider available right now" }, adloggs: {} };
  const updates: any[] = [];
  t.mock.method(Shipment, "findById", () => ({ select: () => ({ lean: async () => shipment }) }));
  t.mock.method(Shipment, "updateOne", async (filter: any, update: any) => { updates.push({ filter, update }); return { modifiedCount: 1 }; });
  const now = new Date("2026-12-07T13:00:00Z");
  const result = await retryFailedBooking(String(shipment._id), { adminId: String(new mongoose.Types.ObjectId()) }, now);
  assert.equal(result.ok, true);
  const [{ filter, update }] = updates;
  assert.equal(filter["bookingIntent.state"], "RETRYABLE_FAILURE");
  assert.deepEqual(filter["adloggs.orderUuid"], { $exists: false });
  assert.deepEqual(update.$set, { "bookingIntent.nextAttemptAt": now, "bookingIntent.updatedAt": now }, "only the timing changes; counters and state stay");
  assert.equal(update.$push["adloggs.adminActions"].action, "RETRY_BOOKING_NOW");
});

test("panel: retrying bookings show the last answer and a 'Try again now' button", () => {
  const panel = fe("modules/admin/pages/deliveryPartner/DeliveryPartnerShipments.tsx");
  assert.match(panel, /const retryingBooking = row\.bookingIntent\?\.state === "RETRYABLE_FAILURE" && !!ext && !ext\.orderUuid && row\.status === "READY_FOR_PICKUP";/);
  assert.match(panel, /Last answer: /);
  assert.match(panel, /"Try again now"/);
});
