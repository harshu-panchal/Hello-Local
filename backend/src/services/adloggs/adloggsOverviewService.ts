import Shipment from "../../models/Shipment";
import Order from "../../models/Order";
import AdloggsWebhookEvent from "../../models/AdloggsWebhookEvent";
import { needsActionQuery } from "../shipmentOperationsService";
import { listPendingCodRemittances } from "./adloggsCodSettlementService";

/**
 * Delivery Partner overview: plain counts for the admin's daily screen.
 * Read-only; makes no Adloggs calls and changes nothing.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;

/** Midnight today / the 1st of this month, in India time. */
export function istPeriodStarts(now: Date) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const day = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS;
  const month = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS;
  return { today: new Date(day), month: new Date(month) };
}

const money = (value: number) => Math.round(value * 100) / 100;

export async function getAdloggsOverview(now = new Date()) {
  const { today, month } = istPeriodStarts(now);
  const adloggs = { deliveryProvider: "ADDLOGS" };
  const [preparing, waitingForRider, riderToStore, onTheWay, deliveredToday, needsAction, pendingCod, received, lastEvent] = await Promise.all([
    Shipment.countDocuments({ ...adloggs, status: { $in: ["CREATED", "PREPARING"] } }),
    Shipment.countDocuments({ ...adloggs, status: "READY_FOR_PICKUP", "adloggs.providerStatus": { $nin: ["ASSIGNED", "ARRIVED_AT_PICKUP"] } }),
    Shipment.countDocuments({ ...adloggs, status: "READY_FOR_PICKUP", "adloggs.providerStatus": { $in: ["ASSIGNED", "ARRIVED_AT_PICKUP"] } }),
    Shipment.countDocuments({ ...adloggs, status: "PICKED_UP" }),
    Shipment.countDocuments({ ...adloggs, status: "DELIVERED", statusChangedAt: { $gte: today } }),
    needsActionQuery().then(query => Shipment.countDocuments(query)),
    listPendingCodRemittances(),
    Order.aggregate([
      { $match: { deliveryProvider: "ADDLOGS", "externalCodRemittance.confirmedAt": { $gte: month } } },
      { $group: { _id: null, amount: { $sum: "$externalCodRemittance.amountReceived" }, orders: { $sum: 1 } } },
    ]),
    AdloggsWebhookEvent.findOne({}).sort({ receivedAt: -1 }).select("receivedAt").lean(),
  ]);
  const known = pendingCod.filter(row => row.expectedAmount !== null);
  return {
    shipments: { preparing, waitingForRider, riderToStore, onTheWay, deliveredToday, needsAction },
    cod: {
      pendingOrders: pendingCod.length,
      pendingAmount: money(known.reduce((sum, row) => sum + (row.expectedAmount ?? 0), 0)),
      /** Orders whose collected amount is unknown or has a problem to check. */
      pendingWithProblem: pendingCod.filter(row => row.expectedAmount === null || row.problem).length,
      receivedThisMonth: { amount: money(received[0]?.amount ?? 0), orders: received[0]?.orders ?? 0 },
    },
    lastWebhookAt: (lastEvent as any)?.receivedAt ?? null,
    generatedAt: now,
  };
}
