import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Order from "../models/Order";
import OrderItem from "../models/OrderItem";
import Seller from "../models/Seller";
import Shipment from "../models/Shipment";
import Commission from "../models/Commission";
import OrderEffect from "../models/OrderEffect";
import PlatformWallet from "../models/PlatformWallet";
import WalletTransaction from "../models/WalletTransaction";
import { expectedCodRemittance, confirmCodRemittance, settleExternalCodOrder } from "../services/adloggs/adloggsCodSettlementService";

/** Adloggs COD seller settlement: sellers are paid once, only after the remittance is confirmed. Mocked models. */

const oid = () => new mongoose.Types.ObjectId();
const NOW = new Date("2026-12-01T10:00:00Z");
const query = (get: () => any) => {
  const q: any = { session: () => q, select: () => q, lean: () => q, sort: () => q, limit: () => q, populate: () => q,
    then: (res: any, rej: any) => new Promise(resolve => resolve(get())).then(res, rej) };
  return q;
};

function world(t: any, overrides: any = {}) {
  const orderId = oid(), sellerA = oid(), sellerB = oid(), admin = String(oid());
  const items = [
    { _id: oid(), order: orderId, seller: sellerA, product: oid(), total: 100, discountAmount: 0, commissionRate: 10, status: "Delivered" },
    { _id: oid(), order: orderId, seller: sellerB, product: oid(), total: 200, discountAmount: 0, commissionRate: 10, status: "Delivered" },
  ];
  const order: any = { _id: orderId, orderNumber: "ORD-COD-1", deliveryProvider: "ADDLOGS", paymentMethod: "COD", paymentStatus: "Paid",
    status: "Delivered", subtotal: 300, total: 335, shipping: 30, platformFee: 5, discount: 0, tipAmount: 0, items: items.map(i => i._id), ...overrides };
  order.save = async () => order;
  const shipments = [
    { order: orderId, status: "DELIVERED", shipmentNumber: "S1", adloggs: { codCollectibleAmount: 111.67 } },
    { order: orderId, status: "DELIVERED", shipmentNumber: "S2", adloggs: { codCollectibleAmount: 223.33 } },
  ];
  const effects: any[] = [], commissions: any[] = [], transactions: any[] = [], balances = new Map<string, number>();
  const wallet: any = { totalPlatformEarning: 0, totalAdminEarning: 0, currentPlatformBalance: 0, save: async () => wallet };

  t.mock.method(mongoose, "startSession", async () => ({ endSession: async () => {}, withTransaction: async (work: any) => work() }));
  t.mock.method(mongoose.models.OrderOperationLock, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(Order, "findById", () => query(() => order));
  t.mock.method(Order, "updateOne", async (filter: any, update: any) => {
    if (filter["externalCodRemittance.settledAt"] && order.externalCodRemittance?.settledAt) return { modifiedCount: 0 };
    if (update.$set?.["externalCodRemittance.settledAt"]) order.externalCodRemittance.settledAt = update.$set["externalCodRemittance.settledAt"];
    return { modifiedCount: 1 };
  });
  t.mock.method(Shipment, "find", () => query(() => shipments));
  t.mock.method(OrderEffect, "updateOne", async (filter: any, update: any) => { effects.push({ filter, update }); return {}; });
  t.mock.method(OrderItem, "findById", (id: any) => query(() => items.find(i => String(i._id) === String(id)) ?? null));
  t.mock.method(Seller, "findById", () => query(() => ({ _id: oid() })));
  t.mock.method(Seller, "updateOne", async (filter: any, update: any) => {
    const key = String(filter._id); balances.set(key, Math.round(((balances.get(key) ?? 0) + update.$inc.balance) * 100) / 100); return { matchedCount: 1 };
  });
  t.mock.method(Commission, "find", (filter: any = {}) => query(() => commissions.filter(c => !filter.status || c.status === filter.status)));
  t.mock.method(Commission, "create", async (record: any) => {
    const doc: any = { ...record, save: async () => doc }; commissions.push(doc); return doc;
  });
  t.mock.method(PlatformWallet, "findOne", () => query(() => wallet));
  t.mock.method(WalletTransaction, "findOne", (filter: any) => query(() => transactions.find(x => x.reference === filter.reference) ?? null));
  t.mock.method(WalletTransaction, "create", async (records: any[]) => { const made = records.map(r => ({ _id: oid(), ...r })); transactions.push(...made); return made; });
  return { orderId: String(orderId), order, shipments, effects, commissions, transactions, balances, wallet, sellerA: String(sellerA), sellerB: String(sellerB), admin };
}

test("expected remittance: only what riders collected on delivered shipments; unknown amounts are never guessed", () => {
  const s = (status: string, amount?: number) => ({ status, adloggs: amount === undefined ? {} : { codCollectibleAmount: amount } });
  assert.equal(expectedCodRemittance([s("DELIVERED", 111.67), s("DELIVERED", 223.33)]).amount, 335);
  assert.equal(expectedCodRemittance([s("DELIVERED", 100), s("CANCELLED", 50), s("RETURNED_TO_ORIGIN", 70)]).amount, 100, "cancelled and returned-to-origin collect nothing");
  assert.equal(expectedCodRemittance([s("RETURNED", 80)]).amount, 80, "a later customer return keeps the collected cash");
  assert.equal(expectedCodRemittance([s("DELIVERED", 100), s("DELIVERED")]).amount, null);
  assert.equal(expectedCodRemittance([s("CANCELLED", 50)]).amount, null);
});

test("confirmation: validated, requires a note for any difference, queues one settlement, accepted once", async t => {
  const w = world(t);
  const base = { reference: "UTR-123456", adminId: w.admin };
  for (const bad of [{ ...base, amountReceived: 0 }, { ...base, amountReceived: "335" }, { ...base, amountReceived: 335, reference: "x" }, { ...base, amountReceived: 335, adminId: "" }]) {
    const result: any = await confirmCodRemittance(w.orderId, bad as any, NOW);
    assert.equal(result.ok, false);
  }
  const short: any = await confirmCodRemittance(w.orderId, { ...base, amountReceived: 300 }, NOW);
  assert.deepEqual([short.ok, short.status, short.expectedAmount], [false, 409, 335]);
  assert.equal(w.effects.length, 0, "nothing queued by refused requests");
  const ok = await confirmCodRemittance(w.orderId, { ...base, amountReceived: 300, note: "Adloggs deducted its delivery charge" }, NOW);
  assert.equal(ok.ok, true);
  assert.deepEqual([w.order.externalCodRemittance.amountReceived, w.order.externalCodRemittance.amountExpected, w.order.externalCodRemittance.reference], [300, 335, "UTR-123456"]);
  assert.equal(w.effects.length, 1);
  assert.equal(w.effects[0].filter._id, `${w.orderId}:external-settlement`);
  assert.equal(w.effects[0].update.$set.status, "Pending");
  const again: any = await confirmCodRemittance(w.orderId, { ...base, amountReceived: 335 }, NOW);
  assert.deepEqual([again.ok, again.status], [false, 409]);
  assert.equal(w.effects.length, 1);
});

test("confirmation: refused for undelivered, in-house or online orders", async t => {
  for (const override of [{ status: "Accepted" }, { deliveryProvider: "IN_HOUSE" }, { paymentMethod: "Online" }]) {
    const w = world(t, override);
    const result: any = await confirmCodRemittance(w.orderId, { amountReceived: 335, reference: "UTR-123456", adminId: w.admin }, NOW);
    assert.deepEqual([result.ok, result.status], [false, 409], JSON.stringify(override));
    assert.equal(w.effects.length, 0);
  }
});

test("settlement: refused without a confirmed remittance; pays each seller net of commission exactly once", async t => {
  const w = world(t);
  await assert.rejects(settleExternalCodOrder(w.orderId, NOW), /confirmed remittance/);
  assert.equal(w.transactions.length, 0);

  await confirmCodRemittance(w.orderId, { amountReceived: 335, reference: "UTR-123456", adminId: w.admin }, NOW);
  assert.deepEqual(await settleExternalCodOrder(w.orderId, NOW), { settled: true, sellersPaid: 2 });
  assert.deepEqual([w.balances.get(w.sellerA), w.balances.get(w.sellerB)], [90, 180], "item total minus 10% commission; no provider fee deducted");
  assert.ok(w.commissions.every(c => c.status === "Paid"));
  assert.ok(w.transactions.every(x => x.userType === "SELLER" && x.reference.startsWith("EXT-COD-SELLER-")));
  // admin earning: product commission 30 + platform fee 5 + delivery charge 30 = 65
  assert.deepEqual([w.wallet.totalPlatformEarning, w.wallet.totalAdminEarning, w.wallet.currentPlatformBalance], [335, 65, 65]);

  assert.deepEqual(await settleExternalCodOrder(w.orderId, NOW), { settled: false, sellersPaid: 0 }, "replay changes nothing");
  assert.equal(w.transactions.length, 2);
  assert.deepEqual([w.wallet.totalPlatformEarning, w.wallet.totalAdminEarning], [335, 65]);
});

test("API and UI: admin-only routes, session admin, and a confirmation step", () => {
  const fs = require("fs"), path = require("path");
  const src = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const routes = src("routes/adminRoutes.ts");
  const guard = routes.indexOf("requireUserType");
  for (const route of ['"/delivery-providers/adloggs/cod-remittances"', '"/orders/:id/adloggs/cod-remittance"']) {
    assert.ok(guard > 0 && guard < routes.indexOf(route), route);
  }
  assert.match(src("modules/admin/controllers/adminAdloggsController.ts"), /adminId: String\(req\.user\?\.userId \?\? ""\)/);
  const card = fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", "modules", "admin", "components", "CodRemittanceCard.tsx"), "utf8");
  assert.match(card, /window\.confirm/);
  assert.match(card, /if \(!canSubmit \|\| busy\) return;/);
});
