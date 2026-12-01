import type { AdminShipmentRow } from "../../../services/api/admin/adminShipmentService";
import type { ExternalCancellationAction } from "../../../services/api/admin/adminAdloggsService";

/**
 * Which audited Adloggs cancellation/return decisions apply to a shipment row
 * (null = none). Shared by Shipment Operations and the Delivery Partner screens.
 */
export function cancellationActions(row: AdminShipmentRow): { actions: ExternalCancellationAction[]; context: string } | null {
  const ext = row.external;
  if (!ext) return null;
  if (ext.rtoVerified && ext.rtoResolution !== "REFUNDED") return { actions: ["RESOLVE_RTO_REFUND_RESTOCK", "RESOLVE_RTO_REFUND_NO_RESTOCK"],
    context: "Adloggs returned this shipment to the store (verified). It is not a delivery; nothing was refunded or restocked yet." };
  if (ext.providerCancelledUnhandled) return { actions: ["ACCEPT_PROVIDER_CANCELLATION", "REBOOK_AFTER_PROVIDER_CANCELLATION"],
    context: "Adloggs cancelled this delivery. Nothing was cancelled or refunded in Hello Local yet." };
  if (ext.cancellationRequest === "BLOCKED") return { actions: ["RETRY_PROVIDER_CANCELLATION", "WITHDRAW_CANCELLATION_REQUEST"],
    context: `Cancellation blocked: ${ext.cancellationBlockedReason ?? "Adloggs did not confirm"}. No refund was made.` };
  if (ext.cancellation === "UNKNOWN" || ext.cancellation === "REJECTED") return { actions: ["RETRY_PROVIDER_CANCELLATION", "WITHDRAW_CANCELLATION_REQUEST"],
    context: "The Adloggs cancellation could not be confirmed. No refund was made." };
  if (ext.cancellationRequest === "AWAITING_PROVIDER") return { actions: ["WITHDRAW_CANCELLATION_REQUEST"],
    context: "A cancellation is waiting for Adloggs to confirm. The refund follows confirmation." };
  return null;
}
