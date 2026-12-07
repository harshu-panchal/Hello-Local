import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Shipment from "../models/Shipment";
import { toAdloggsOrderCategory, ADLOGGS_ACCEPTED_CATEGORIES } from "../services/adloggs/adloggsPayload";
import { retryFailedBooking } from "../services/adloggs/adloggsBookingService";
import { canTransitionBookingIntent } from "../services/bookingIntentService";

/**
 * Adloggs order_category (live rejection, 7 Dec 2026): "must be 'Food and Beverage',
 * 'Grocery', 'Electric', 'Electronics','Pharma', or start with 'Others-'".
 */

const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");
const isAccepted = (value: string) => (ADLOGGS_ACCEPTED_CATEGORIES as readonly string[]).includes(value) || /^Others-.+/.test(value);

test("category conversion: Adloggs' own values pass through; everything else becomes Others-<text>", () => {
  for (const value of ADLOGGS_ACCEPTED_CATEGORIES) assert.equal(toAdloggsOrderCategory(value), value);
  assert.equal(toAdloggsOrderCategory("grocery"), "Grocery", "letter case");
  assert.equal(toAdloggsOrderCategory("  FOOD   AND beverage "), "Food and Beverage");
  assert.equal(toAdloggsOrderCategory("Health & Pharmacy"), "Pharma");
  assert.equal(toAdloggsOrderCategory("Medicines"), "Pharma");
  assert.equal(toAdloggsOrderCategory("Electrical"), "Electric");
  assert.equal(toAdloggsOrderCategory("Food"), "Food and Beverage");
  assert.equal(toAdloggsOrderCategory("Jewellery & Accessories"), "Others-Jewellery & Accessories", "the failed live order's category");
  assert.equal(toAdloggsOrderCategory("आभूषण"), "Others-आभूषण");
  assert.equal(toAdloggsOrderCategory("Others-Toys"), "Others-Toys", "already prefixed stays as is");
  assert.equal(toAdloggsOrderCategory("others - toys"), "Others-toys");
  assert.equal(toAdloggsOrderCategory("Others"), "Others-General");
  for (const value of ["Grocery", "Fashion & Clothing", "Jewellery & Accessories", "Others", "pharmacy", "x y"]) {
    assert.ok(isAccepted(toAdloggsOrderCategory(value)), value);
  }
});

test("the booking sends the converted category (frozen first-attempt snapshots included)", () => {
  assert.match(src("services/adloggs/adloggsPayload.ts"), /order_category: toAdloggsOrderCategory\(pickup\.category\),/);
});

function world(t: any, shipment: any) {
  const updates: any[] = [];
  t.mock.method(Shipment, "findById", () => ({ select: () => ({ lean: async () => shipment }) }));
  t.mock.method(Shipment, "updateOne", async (filter: any, update: any) => { updates.push({ filter, update }); return { modifiedCount: 1 }; });
  return updates;
}
const failed = (extra: any = {}) => ({ _id: new mongoose.Types.ObjectId(), deliveryProvider: "ADDLOGS", status: "READY_FOR_PICKUP",
  bookingIntent: { state: "FAILED", attempts: 1, lastError: "Adloggs rejected the booking (BUSINESS_REJECTION): Order category must be ..." }, adloggs: {}, ...extra });

test("retry: a failed booking is re-queued atomically, audited, with a fresh store snapshot", async t => {
  const shipment = failed();
  const updates = world(t, shipment);
  const adminId = String(new mongoose.Types.ObjectId());
  const result = await retryFailedBooking(String(shipment._id), { adminId, reason: "Category fixed" }, new Date("2026-12-07T12:00:00Z"));
  assert.equal(result.ok, true);
  const [{ filter, update }] = updates;
  assert.deepEqual(filter, { _id: String(shipment._id), deliveryProvider: "ADDLOGS", status: "READY_FOR_PICKUP", "bookingIntent.state": "FAILED", "adloggs.orderUuid": { $exists: false } },
    "guarded in the same update: still failed, still waiting for pickup, never booked");
  assert.equal(update.$set["bookingIntent.state"], "PENDING");
  assert.equal(update.$set["bookingIntent.attempts"], 0);
  assert.ok("adloggs.pickupSnapshot" in update.$unset, "corrected store data is used");
  assert.ok("bookingIntent.lastError" in update.$unset);
  const audit = update.$push["adloggs.adminActions"];
  assert.equal(audit.action, "RETRY_FAILED_BOOKING");
  assert.equal(String(audit.adminId), adminId);
  assert.match(audit.evidence, /BUSINESS_REJECTION/, "the old error is kept in the audit trail");
  assert.equal(canTransitionBookingIntent("FAILED", "PENDING"), true);
  assert.equal(canTransitionBookingIntent("FAILED", "CLAIMED"), false, "workers never pick up a failed booking by themselves");
});

test("retry is refused when it could double-book or the shipment moved on", async t => {
  const cases: Array<[any, number, RegExp]> = [
    [failed({ bookingIntent: { state: "OUTCOME_UNKNOWN" } }), 409, /Only a failed or retrying booking/],
    [failed({ bookingIntent: { state: "BOOKED" } }), 409, /Only a failed or retrying booking/],
    [failed({ adloggs: { orderUuid: "u-1" } }), 409, /already has an Adloggs order/],
    [failed({ status: "CANCELLED" }), 409, /no longer waiting for pickup/],
    [failed({ deliveryProvider: "IN_HOUSE" }), 409, /Only Adloggs bookings/],
  ];
  for (const [shipment, status, message] of cases) {
    t.mock.restoreAll();
    const updates = world(t, shipment);
    const result: any = await retryFailedBooking(String(shipment._id), { adminId: "x" });
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.match(result.message, message);
    assert.equal(updates.length, 0, "nothing changed");
  }
  t.mock.restoreAll();
  t.mock.method(Shipment, "findById", () => ({ select: () => ({ lean: async () => null }) }));
  assert.equal(((await retryFailedBooking(String(new mongoose.Types.ObjectId()), { adminId: "x" })) as any).status, 404);
  assert.equal(((await retryFailedBooking("bad", { adminId: "x" })) as any).status, 400);
});

test("route is admin-only; the panel shows the reason and a confirmed Retry button", () => {
  const routes = src("routes/adminRoutes.ts");
  const guard = routes.indexOf("requireUserType");
  assert.ok(guard > 0 && guard < routes.indexOf('"/shipments/:id/adloggs/retry-booking"'));
  assert.match(src("modules/admin/controllers/adminAdloggsController.ts"), /adminId: String\(req\.user\?\.userId \?\? ""\)/);
  const panel = fe("modules/admin/pages/deliveryPartner/DeliveryPartnerShipments.tsx");
  assert.match(panel, /row\.bookingIntent\.lastError/, "reason shown");
  assert.match(panel, /Yes, book with Adloggs again/, "two-step confirmation");
  assert.match(panel, /row\.bookingIntent\?\.state === "FAILED" && !!ext && !ext\.orderUuid && row\.status === "READY_FOR_PICKUP"/);
  const suggestions = fe("utils/deliveryCategory.ts");
  for (const value of ADLOGGS_ACCEPTED_CATEGORIES) assert.ok(suggestions.includes(`"${value}"`), value);
});
