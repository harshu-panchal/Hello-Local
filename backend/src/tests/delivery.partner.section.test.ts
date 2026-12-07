import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import Shipment from "../models/Shipment";
import Order from "../models/Order";
import Product from "../models/Product";
import ShipmentReconciliation from "../models/ShipmentReconciliation";
import AdloggsWebhookEvent from "../models/AdloggsWebhookEvent";
import { listShipments, parseListQuery, needsActionQuery, SHIPMENT_FILTERS } from "../services/shipmentOperationsService";
import { getAdloggsOverview, istPeriodStarts } from "../services/adloggs/adloggsOverviewService";
import { setProductShippingWeight, listProductsMissingWeight } from "../services/adloggs/adloggsAdminService";

/** Delivery Partner (Adloggs) admin section: server pieces and screen wiring. */

const oid = () => new mongoose.Types.ObjectId();
const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
const chain = (value: any) => { const q: any = { select: () => q, lean: () => q, sort: () => q, skip: () => q, limit: () => q, populate: () => q,
  then: (resolve: any, reject: any) => Promise.resolve(typeof value === "function" ? value() : value).then(resolve, reject) }; return q; };

test("list query: new simple tabs and a safe order-number search; old filters unchanged", () => {
  for (const filter of ["needs_action", "on_the_way", "closed", "all", "attention", "booking_unknown", "return_to_origin"]) {
    assert.ok((SHIPMENT_FILTERS as readonly string[]).includes(filter), filter);
  }
  assert.deepEqual(parseListQuery({ filter: "on_the_way" }), { filter: "on_the_way", page: 1, limit: 20 });
  assert.deepEqual(parseListQuery({ filter: "all", q: "  HL10 " }), { filter: "all", page: 1, limit: 20, q: "HL10" });
  assert.deepEqual(parseListQuery({ q: "   " }), { filter: "all", page: 1, limit: 20 }, "blank search is ignored");
  assert.throws(() => parseListQuery({ q: "x".repeat(41) }), /at most 40/);
  assert.throws(() => parseListQuery({ q: { $ne: "" } }), /must be text/);
  assert.throws(() => parseListQuery({ filter: "nope" }), /Unknown filter/);
});

test("needs action = exactly the shipments the screens ask an admin to decide on", async t => {
  const pending = oid();
  t.mock.method(Order, "find", () => chain([{ _id: pending }]));
  const query: any = await needsActionQuery();
  assert.deepEqual(query.$or, [
    { "attention.at": { $exists: true } },
    { "bookingIntent.state": { $in: ["FAILED", "OUTCOME_UNKNOWN"] } },
    { order: { $in: [pending] } },
    { "adloggs.cancellation.state": { $in: ["REJECTED", "UNKNOWN"] } },
    { "adloggs.pendingLocalCancellation.state": "BLOCKED" },
    { "adloggs.providerStatus": "CANCELLED", status: { $ne: "CANCELLED" }, "adloggs.pendingLocalCancellation.state": { $ne: "AWAITING_PROVIDER" } },
    { status: "RETURNED_TO_ORIGIN", "adloggs.providerStatus": "RTO_DELIVERED", "adloggs.rto.resolution.state": { $ne: "REFUNDED" } },
  ]);
});

test("listing: tabs, search (regex-escaped, combined with the tab), and the new display fields", async t => {
  const orderId = oid();
  let captured: any;
  let orderFilter: any;
  t.mock.method(Order, "find", (filter: any) => { orderFilter = filter; return chain([{ _id: orderId }]); });
  const row = {
    _id: oid(), shipmentNumber: "HL1-S1", status: "PICKED_UP", deliveryProvider: "ADDLOGS", createdAt: new Date("2026-12-01T09:00:00Z"),
    statusChangedAt: new Date("2026-12-01T09:30:00Z"),
    order: { _id: orderId, orderNumber: "HL1", status: "Shipped" }, seller: { _id: oid(), storeName: "Store" },
    bookingIntent: { state: "BOOKED", attempts: 1, leaseToken: "secret" },
    history: [{ status: "CREATED", at: new Date("2026-12-01T09:00:00Z") }, { status: "PICKED_UP", at: new Date("2026-12-01T09:30:00Z") }],
    adloggs: { orderUuid: "u-1", providerStatus: "OUT_FOR_DELIVERY", codCollectibleAmount: 240, trackUrl: "https://track.adloggs.example/x", bookedAt: new Date("2026-12-01T09:05:00Z"),
      statusEvents: [{ status: "ASSIGNED", code: 3, receivedAt: new Date("2026-12-01T09:10:00Z"), source: "WEBHOOK" }] },
  };
  t.mock.method(Shipment, "find", (query: any) => { captured = query; return chain([row]); });
  t.mock.method(Shipment, "countDocuments", async () => 1);
  t.mock.method(ShipmentReconciliation, "find", () => chain([]));

  const result = await listShipments({ filter: "on_the_way", page: 1, limit: 20, q: "HL1.*" });
  assert.deepEqual(captured.$and[0], { status: { $in: ["CREATED", "PREPARING", "READY_FOR_PICKUP", "PICKED_UP"] } });
  assert.equal(String(orderFilter.orderNumber), String(/^HL1\.\*/i), "search text is escaped, starts-with only");
  assert.deepEqual(captured.$and[1].$or[1], { order: { $in: [orderId] } });

  const [item] = result.data as any[];
  assert.equal(item.statusChangedAt.toISOString(), "2026-12-01T09:30:00.000Z");
  assert.deepEqual(item.timeline.map((step: any) => step.status), ["CREATED", "PICKED_UP"]);
  assert.equal(item.external.codAmount, 240);
  assert.equal(item.external.trackUrl, "https://track.adloggs.example/x");
  assert.deepEqual(item.external.providerEvents.map((event: any) => event.status), ["ASSIGNED"]);
  assert.equal(JSON.stringify(item).includes("secret"), false, "lease tokens stay hidden");

  row.adloggs.trackUrl = "javascript:alert(1)";
  const [unsafe] = (await listShipments({ filter: "closed", page: 1, limit: 20 })).data as any[];
  assert.equal(unsafe.external.trackUrl, null, "only https tracking links are shown");
  assert.deepEqual(captured, { status: { $in: ["CANCELLED", "RETURNED", "RETURNED_TO_ORIGIN"] } }, "no search = plain tab query");
});

test("overview: India-time day/month, Adloggs-only counts, COD totals", async t => {
  const { today, month } = istPeriodStarts(new Date("2026-12-01T20:00:00Z")); // 2 Dec 01:30 IST
  assert.equal(today.toISOString(), "2026-12-01T18:30:00.000Z");
  assert.equal(month.toISOString(), "2026-11-30T18:30:00.000Z");

  const filters: any[] = [];
  t.mock.method(Order, "find", (filter: any) => {
    if (filter.paymentMethod === "COD") return chain([{ _id: oid(), orderNumber: "A", total: 240 }, { _id: oid(), orderNumber: "B", total: 100 }]);
    return chain([]);
  });
  t.mock.method(Shipment, "find", () => chain([]));
  t.mock.method(Shipment, "countDocuments", async (filter: any) => { filters.push(filter); return filters.length; });
  t.mock.method(Order, "aggregate", async () => [{ amount: 1500.5, orders: 3 }]);
  t.mock.method(AdloggsWebhookEvent, "findOne", () => chain({ receivedAt: new Date("2026-12-01T10:00:00Z") }));

  const overview = await getAdloggsOverview(new Date("2026-12-01T10:00:00Z"));
  assert.deepEqual(Object.keys(overview.shipments), ["preparing", "waitingForRider", "riderToStore", "onTheWay", "deliveredToday", "needsAction"]);
  for (const filter of filters.slice(0, 5)) assert.equal(filter.deliveryProvider, "ADDLOGS", "tiles count Adloggs shipments only");
  assert.deepEqual(filters[4].statusChangedAt, { $gte: new Date("2026-11-30T18:30:00.000Z") });
  assert.equal(overview.cod.pendingOrders, 2);
  assert.equal(overview.cod.pendingWithProblem, 2, "no shipment data = amount unknown, flagged for checking");
  assert.deepEqual(overview.cod.receivedThisMonth, { amount: 1500.5, orders: 3 });
  assert.equal(new Date(overview.lastWebhookAt as any).toISOString(), "2026-12-01T10:00:00.000Z");
});

test("shipping weight fix: sets only the weight, validated; list shows active published products", async t => {
  const updates: any[] = [];
  t.mock.method(Product, "updateOne", async (filter: any, update: any) => { updates.push([filter, update]); return { matchedCount: filter._id === "missing0000000000000000a" ? 0 : 1 }; });
  const id = String(oid());
  assert.deepEqual(await setProductShippingWeight(id, "0.5"), { ok: true, message: "Shipping weight saved." });
  assert.deepEqual(updates[0], [{ _id: id }, { $set: { shippingWeightKg: 0.5 } }], "nothing else on the product changes");
  for (const bad of ["", null, "0", "-1", "abc", 5000]) assert.equal((await setProductShippingWeight(id, bad)).ok, false, String(bad));
  assert.equal((await setProductShippingWeight("not-an-id", 1)).status, 400);
  assert.equal(updates.length, 1);

  let filter: any;
  t.mock.method(Product, "find", (f: any) => { filter = f; return chain([{ _id: oid(), productName: "Milk", mainImage: "m.jpg", seller: { storeName: "Vendor" } }]); });
  const rows = await listProductsMissingWeight();
  assert.deepEqual(filter, { status: "Active", publish: true, $or: [{ shippingWeightKg: { $exists: false } }, { shippingWeightKg: null }] });
  assert.deepEqual(rows.map(row => [row.productName, row.storeName, row.image]), [["Milk", "Vendor", "m.jpg"]]);
});

test("routes: new endpoints are admin-only", () => {
  const routes = src("routes/adminRoutes.ts");
  const guard = routes.indexOf("requireUserType");
  for (const route of ['"/delivery-providers/adloggs/overview"', '"/delivery-providers/adloggs/products-missing-weight"', '"/delivery-providers/adloggs/products/:productId/weight"']) {
    assert.ok(guard > 0 && guard < routes.indexOf(route), route);
  }
  assert.match(src("services/adloggs/adloggsAdminService.ts"), /current: \{ pickupPincode: seller\.pickupPincode \?\? ""/);
});

test("screens: new section, routes, old links redirect, Delivery Boy page slimmed, no unsafe controls", () => {
  const app = fe("App.tsx");
  for (const route of ["delivery-partner/overview", "delivery-partner/shipments", "delivery-partner/shipments/advanced", "delivery-partner/cod", "delivery-partner/setup"]) {
    assert.ok(app.includes(`path="${route}"`), route);
  }
  assert.match(app, /<Route path="shipments" element=\{<Navigate to="\/admin\/delivery-partner\/shipments" replace \/>\} \/>/);
  assert.match(app, /<Route path="delivery-partner\/shipments\/advanced" element=\{<AdminShipments \/>\} \/>/, "the full old screen stays available");

  const sidebar = fe("modules/admin/components/AdminSidebar.tsx");
  assert.doesNotMatch(sidebar, /label: "Shipment Operations"/);
  for (const label of ["Delivery Partner", "Overview", "Shipments", "COD Money", "Setup & Health"]) assert.ok(sidebar.includes(`label: "${label}"`), label);

  const deliveryBoy = fe("modules/admin/pages/AdminManageDeliveryBoy.tsx");
  assert.doesNotMatch(deliveryBoy, /AdloggsStatusCard/);
  assert.match(deliveryBoy, /<InHouseDeliveryToggleCard[\s/]/);
  assert.match(deliveryBoy, /<DeliveryProviderCard /);
  assert.match(deliveryBoy, /to="\/admin\/delivery-partner\/overview"/);

  const setup = fe("modules/admin/pages/deliveryPartner/DeliveryPartnerSetup.tsx");
  assert.match(setup, /<AdloggsStatusCard \/>/);
  assert.match(setup, /<DeliveryProviderCard \/>/);
  assert.match(fe("modules/admin/components/AdloggsStatusCard.tsx"), /splitBlockers\(status\.capabilities\.blockers\)/);
  assert.match(fe("modules/admin/pages/deliveryPartner/DeliveryPartnerCod.tsx"), /<CodRemittanceCard alwaysShow/);

  const shipments = code(fe("modules/admin/pages/deliveryPartner/DeliveryPartnerShipments.tsx"));
  assert.match(shipments, /cancellationActions\(row\)/, "same decision rules as Shipment Operations");
  assert.match(shipments, /rel="noopener noreferrer"/);
  for (const file of ["DeliveryPartnerOverview.tsx", "DeliveryPartnerShipments.tsx", "DeliveryPartnerCod.tsx", "DeliveryPartnerSetup.tsx", "FixDataDialogs.tsx"]) {
    const page = code(fe(`modules/admin/pages/deliveryPartner/${file}`));
    // "Retry booking" exists only for FAILED bookings with no Adloggs order (guarded + audited, see adloggs.category.retry.test).
    assert.doesNotMatch(page, /Book (now|shipment)|Mark (as )?(delivered|picked)|set(Shipment|Order)Status|update(Shipment|Order)Status|apiKey|x-api-key|leaseToken/i, file);
  }
  assert.match(code(fe("modules/admin/pages/AdminShipments.tsx")), /import \{ cancellationActions \} from "\.\.\/components\/shipmentDecisions";/);
});

test("plain statuses: decisions first, then the delivery stage in everyday words", () => {
  const ui = fe("modules/admin/pages/deliveryPartner/deliveryPartnerUi.tsx");
  const order = ["Not sure if Adloggs booked it", "Adloggs cancelled it: decide", "Returned to store: decide the refund", "Cancellation not confirmed", "Booking failed", "Needs a re-sync",
    "Cancelling…", "Returning to store", "Waiting for the store to accept", "Store is packing", "Booking with Adloggs…", "Rider at the store", "Rider going to the store",
    "Booked, waiting for a rider", "Out for delivery", "Delivered"];
  let last = -1;
  for (const label of order) {
    const index = ui.indexOf(label);
    assert.ok(index > last, `${label} appears in priority order`);
    last = index;
  }
  assert.match(ui, /return \{ action: blockers\.filter\(text => !isInfo\(text\)\), info: blockers\.filter\(isInfo\) \};/);
});
