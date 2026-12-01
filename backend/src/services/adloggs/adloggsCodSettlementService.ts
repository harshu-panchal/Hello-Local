import mongoose from "mongoose";
import Order from "../../models/Order";
import OrderEffect from "../../models/OrderEffect";
import Shipment from "../../models/Shipment";
import Commission from "../../models/Commission";
import PlatformWallet from "../../models/PlatformWallet";
import { withOrderTransaction } from "../orderTransactionService";

/**
 * Seller settlement for Adloggs COD orders (approved Dec 2026).
 *
 * Adloggs riders collect the cash and Adloggs sends it to Hello Local. An admin
 * confirms that money has arrived; only then are the sellers paid, using the
 * existing commission calculation. This mirrors the in-house rule (sellers are
 * paid after the courier hands the cash over) without touching any courier
 * wallet or courier debt.
 */

const money = (value: number) => Math.round(value * 100) / 100;
const MIN_NOTE = 10;
/** Shipment states whose cash was collected by the rider (a later customer return keeps it). */
const COLLECTED = ["DELIVERED", "RETURNED"];

export interface ExpectedCod { amount: number | null; shipments: number; problem?: string }

/** What the riders collected for an order: the amounts fixed at booking of the delivered shipments. */
export function expectedCodRemittance(shipments: any[]): ExpectedCod {
  const delivered = shipments.filter(shipment => COLLECTED.includes(shipment.status));
  if (!delivered.length) return { amount: null, shipments: 0, problem: "No delivered shipment." };
  if (delivered.some(shipment => typeof shipment.adloggs?.codCollectibleAmount !== "number")) {
    return { amount: null, shipments: delivered.length, problem: "A delivered shipment has no recorded COD amount. Check it with Adloggs." };
  }
  return { amount: money(delivered.reduce((sum, shipment) => sum + shipment.adloggs.codCollectibleAmount, 0)), shipments: delivered.length };
}

/** Delivered Adloggs COD orders still waiting for the remittance confirmation. */
export async function listPendingCodRemittances(limit = 100) {
  const orders: any[] = await Order.find({ deliveryProvider: "ADDLOGS", paymentMethod: "COD", status: "Delivered",
    "externalCodRemittance.confirmedAt": { $exists: false } })
    .select("orderNumber total deliveredAt").sort({ deliveredAt: 1 }).limit(limit).lean();
  if (!orders.length) return [];
  const shipments: any[] = await Shipment.find({ order: { $in: orders.map(order => order._id) } })
    .select("order status shipmentNumber adloggs.codCollectibleAmount").lean();
  return orders.map(order => {
    const own = shipments.filter(shipment => String(shipment.order) === String(order._id));
    const expected = expectedCodRemittance(own);
    return {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      deliveredAt: order.deliveredAt ?? null,
      expectedAmount: expected.amount,
      problem: expected.problem ?? null,
      shipments: own.filter(shipment => COLLECTED.includes(shipment.status))
        .map(shipment => ({ shipmentNumber: shipment.shipmentNumber, collected: shipment.adloggs?.codCollectibleAmount ?? null })),
    };
  });
}

export interface RemittanceRequest { amountReceived: unknown; reference: unknown; note?: unknown; adminId: string }
export type RemittanceResult = { ok: true; message: string } | { ok: false; status: number; message: string; expectedAmount?: number };

/**
 * Admin confirmation that Adloggs has sent the money for one order. Accepted
 * once. A difference from the collected amount (for example provider charges
 * deducted) needs a written note; seller earnings are never reduced by it.
 */
export async function confirmCodRemittance(orderId: string, request: RemittanceRequest, now = new Date()): Promise<RemittanceResult> {
  const fail = (status: number, message: string, expectedAmount?: number) => ({ ok: false as const, status, message, ...(expectedAmount === undefined ? {} : { expectedAmount }) });
  if (!mongoose.Types.ObjectId.isValid(orderId)) return fail(400, "Invalid order id.");
  if (!request.adminId || !mongoose.Types.ObjectId.isValid(request.adminId)) return fail(400, "An authenticated admin is required.");
  const amount = typeof request.amountReceived === "number" ? request.amountReceived : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return fail(400, "Enter the amount received (greater than 0).");
  const reference = typeof request.reference === "string" ? request.reference.trim() : "";
  if (reference.length < 3 || reference.length > 120) return fail(400, "Enter the payment reference (bank / Adloggs settlement reference).");
  const note = typeof request.note === "string" ? request.note.trim().slice(0, 300) : "";

  return withOrderTransaction(orderId, async session => {
    const order: any = await Order.findById(orderId).session(session);
    if (!order) return fail(404, "Order not found.");
    if (order.deliveryProvider !== "ADDLOGS" || order.paymentMethod !== "COD") return fail(409, "This is not a delivery-partner COD order.");
    if (order.status !== "Delivered") return fail(409, "The order is not delivered yet.");
    if (order.externalCodRemittance?.confirmedAt) return fail(409, "The money for this order was already confirmed.");
    const shipments: any[] = await Shipment.find({ order: orderId }).select("status adloggs.codCollectibleAmount").session(session);
    const expected = expectedCodRemittance(shipments);
    if (expected.amount === null) return fail(409, expected.problem || "The collected amount is unknown.");
    if (money(amount) !== expected.amount && note.length < MIN_NOTE) {
      return fail(409, `The amount differs from the collected ₹${expected.amount.toFixed(2)}. Add a note (at least ${MIN_NOTE} characters) explaining the difference.`, expected.amount);
    }
    order.externalCodRemittance = {
      amountReceived: money(amount), amountExpected: expected.amount, reference, note: note || undefined,
      confirmedAt: now, confirmedBy: new mongoose.Types.ObjectId(request.adminId),
    };
    order.settlementStatus = "Pending";
    await order.save({ session });
    // Queue (or release) this order's single settlement effect in the same transaction.
    await OrderEffect.updateOne({ _id: `${orderId}:external-settlement` },
      { $set: { status: "Pending", nextAttemptAt: now, lastError: null }, $setOnInsert: { order: order._id, kind: "ExternalSettlement" } },
      { upsert: true, session });
    return { ok: true as const, message: "Payment confirmed. The sellers are being paid." };
  });
}

/**
 * Pays the sellers of one confirmed COD order and records the platform totals,
 * exactly once (guarded by `externalCodRemittance.settledAt` in the same
 * transaction, plus a unique wallet reference per commission).
 */
export async function settleExternalCodOrder(orderId: string, now = new Date()): Promise<{ settled: boolean; sellersPaid: number }> {
  const { createPendingCommissions, calculateCODOrderBreakdown } = await import("../commissionService");
  const { creditWallet } = await import("../walletManagementService");
  const check: any = await Order.findById(orderId).select("status deliveryProvider paymentMethod externalCodRemittance orderNumber").lean();
  if (!check || check.deliveryProvider !== "ADDLOGS" || check.paymentMethod !== "COD" || check.status !== "Delivered"
    || !check.externalCodRemittance?.confirmedAt) {
    throw new Error("COD settlement requires a delivered delivery-partner order with a confirmed remittance.");
  }
  if (check.externalCodRemittance.settledAt) return { settled: false, sellersPaid: 0 };
  await createPendingCommissions(orderId); // idempotent: one deterministic record per item
  const breakdown = await calculateCODOrderBreakdown(orderId);

  const session = await mongoose.startSession();
  try {
    let outcome = { settled: false, sellersPaid: 0 };
    await session.withTransaction(async () => {
      outcome = { settled: false, sellersPaid: 0 };
      const claimed = await Order.updateOne({ _id: orderId, "externalCodRemittance.settledAt": { $exists: false } },
        { $set: { "externalCodRemittance.settledAt": now } }, { session });
      if (!claimed.modifiedCount) return;
      const commissions: any[] = await Commission.find({ order: orderId, type: "SELLER", status: "Pending" }).session(session);
      let sellerTotal = 0;
      const sellers = new Set<string>();
      for (const commission of commissions) {
        commission.status = "Paid";
        commission.paidAt = now;
        await commission.save({ session });
        const net = money(commission.orderAmount - commission.commissionAmount);
        if (!commission.seller || net <= 0) continue;
        await creditWallet(String(commission.seller), "SELLER", net, `Sale proceeds for COD order ${check.orderNumber} (delivery partner payment confirmed)`,
          orderId, String(commission._id), session, `EXT-COD-SELLER-${commission._id}`);
        sellerTotal = money(sellerTotal + net);
        sellers.add(String(commission.seller));
      }
      const received = check.externalCodRemittance.amountReceived;
      let wallet: any = await PlatformWallet.findOne().session(session);
      if (!wallet) {
        [wallet] = await PlatformWallet.create([{ totalPlatformEarning: 0, currentPlatformBalance: 0, totalAdminEarning: 0,
          pendingFromDeliveryBoy: 0, sellerPendingPayouts: 0, deliveryBoyPendingPayouts: 0 }], { session });
      }
      wallet.totalPlatformEarning = money((wallet.totalPlatformEarning || 0) + received);
      wallet.totalAdminEarning = Math.max(0, money((wallet.totalAdminEarning || 0) + breakdown.totalAdminEarning));
      wallet.currentPlatformBalance = Math.max(0, money((wallet.currentPlatformBalance || 0) + received - sellerTotal));
      await wallet.save({ session });
      outcome = { settled: true, sellersPaid: sellers.size };
    });
    return outcome;
  } finally {
    await session.endSession();
  }
}
