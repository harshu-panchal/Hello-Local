import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { AdminShipmentRow } from "../../../../services/api/admin/adminShipmentService";

/** Shared look and wording for the Delivery Partner (Adloggs) admin screens. */

export const DP_BASE = "/admin/delivery-partner";
export const DP_PATHS = {
  overview: `${DP_BASE}/overview`,
  shipments: `${DP_BASE}/shipments`,
  advanced: `${DP_BASE}/shipments/advanced`,
  cod: `${DP_BASE}/cod`,
  setup: `${DP_BASE}/setup`,
};

export const fieldClass =
  "w-full px-3 py-2 text-sm rounded-xl border border-neutral-300 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600 transition-all";

export const rupees = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const when = (value?: string | null) => (value ? new Date(value).toLocaleString() : "—");

/** "5 min", "2 hr", "3 d" since a time (empty when unknown). */
export function since(value?: string | null, now = Date.now()): string {
  if (!value) return "";
  const minutes = Math.max(0, Math.floor((now - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} hr`;
  return `${Math.floor(minutes / 1440)} d`;
}

/** Page header with breadcrumb, same style as the other admin pages. */
export function PageHeader({ title, subtitle, crumb, actions }: { title: string; subtitle: string; crumb: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 sm:gap-0">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 tracking-tight">{title}</h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-0.5">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {actions}
        <nav aria-label="Breadcrumb" className="text-xs sm:text-sm text-neutral-500">
          <Link to="/admin/dashboard" className="text-rose-700 hover:text-rose-800 font-semibold transition-colors">Dashboard</Link>
          <span className="mx-2 text-neutral-300">/</span>
          {crumb === "Overview" ? (
            <span className="text-neutral-700 font-medium">Delivery Partner</span>
          ) : (
            <>
              <Link to={DP_PATHS.overview} className="text-rose-700 hover:text-rose-800 font-semibold transition-colors">Delivery Partner</Link>
              <span className="mx-2 text-neutral-300">/</span>
              <span className="text-neutral-700 font-medium">{crumb}</span>
            </>
          )}
        </nav>
      </div>
    </div>
  );
}

export type Tone = "red" | "amber" | "blue" | "indigo" | "green" | "neutral" | "orange";
export const TONE_BADGE: Record<Tone, string> = {
  red: "bg-red-50 text-red-800",
  amber: "bg-amber-50 text-amber-800",
  blue: "bg-blue-50 text-blue-800",
  indigo: "bg-indigo-50 text-indigo-800",
  green: "bg-green-50 text-green-800",
  orange: "bg-orange-50 text-orange-800",
  neutral: "bg-neutral-100 text-neutral-600",
};

export interface PlainStatus { label: string; tone: Tone; needsAction: boolean }

/**
 * One plain-language status per shipment, in priority order (decisions first).
 * Uses only facts the server already returns; never invents a state.
 */
export function plainStatus(row: AdminShipmentRow): PlainStatus {
  const ext = row.external;
  const act = (label: string, tone: Tone = "red"): PlainStatus => ({ label, tone, needsAction: true });
  if (ext?.outcomeUnknown) return act(ext.rebookRequested ? "Rebooking waiting for a second admin" : "Not sure if Adloggs booked it: check");
  if (ext?.providerCancelledUnhandled) return act("Adloggs cancelled it: decide what to do");
  if (ext?.rtoVerified && ext.rtoResolution !== "REFUNDED") return act("Returned to store: decide the refund");
  if (ext?.cancellationRequest === "BLOCKED" || ext?.cancellation === "UNKNOWN" || ext?.cancellation === "REJECTED") return act("Cancellation not confirmed: decide");
  if (row.bookingIntent?.state === "FAILED") return act("Booking failed: check");
  if (row.attention || row.syncPending) return act("Needs a re-sync", "amber");
  const info = (label: string, tone: Tone): PlainStatus => ({ label, tone, needsAction: false });
  if (ext?.cancellationRequest === "AWAITING_PROVIDER" || ext?.cancellation === "REQUESTED" || ext?.cancellation === "IN_PROGRESS") return info("Cancelling…", "amber");
  if (ext?.providerStatus === "RETURN_INITIATED") return info("Returning to store", "orange");
  switch (row.status) {
    case "CREATED": return info("Waiting for the store to accept", "neutral");
    case "PREPARING": return info("Store is packing", "neutral");
    case "READY_FOR_PICKUP": {
      if (!ext) return info("Ready, waiting for pickup", "blue");
      const booking = row.bookingIntent?.state;
      if (booking === "RETRYABLE_FAILURE") return info("Booking with Adloggs… (retrying)", "amber");
      if (booking === "PENDING" || booking === "CLAIMED" || booking === "SUBMITTING") return info("Booking with Adloggs…", "amber");
      if (ext.providerStatus === "ARRIVED_AT_PICKUP") return info("Rider at the store", "blue");
      if (ext.providerStatus === "ASSIGNED") return info("Rider going to the store", "blue");
      return info("Booked, waiting for a rider", "blue");
    }
    case "PICKED_UP": return info(ext?.providerStatus === "ARRIVED_AT_DELIVERY" ? "Rider at the customer" : "Out for delivery", "indigo");
    case "DELIVERED": return info("Delivered", "green");
    case "RETURNED": return info("Returned by customer", "neutral");
    case "RETURNED_TO_ORIGIN": return info("Returned to store", "orange");
    case "CANCELLED": return info("Cancelled", "neutral");
    default: return info(row.statusLabel || row.status, "neutral");
  }
}

/** Adloggs readiness notes: real problems vs. information only. */
export function splitBlockers(blockers: string[]): { action: string[]; info: string[] } {
  const isInfo = (text: string) => /^Not yet verified:/i.test(text);
  return { action: blockers.filter(text => !isInfo(text)), info: blockers.filter(isInfo) };
}

export function StatTile({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: Tone; hint?: string }) {
  const color = tone === "red" ? "text-red-700" : tone === "green" ? "text-green-700" : tone === "amber" ? "text-amber-700" : "text-neutral-900";
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3" title={hint}>
      <div className={`text-xl sm:text-2xl font-bold ${color}`}>{value}</div>
      <div className="text-[11px] sm:text-xs text-neutral-500 mt-0.5">{label}</div>
    </div>
  );
}
