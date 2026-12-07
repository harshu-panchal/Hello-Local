import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useToast } from "../../../../context/ToastContext";
import {
  getAdminShipments,
  reconcileOrderShipments,
  type AdminShipmentRow,
  type ShipmentFilter,
} from "../../../../services/api/admin/adminShipmentService";
import { retryAdloggsBooking, type ExternalCancellationAction } from "../../../../services/api/admin/adminAdloggsService";
import ResolveBookingOutcomeDialog from "../../components/ResolveBookingOutcomeDialog";
import ExternalCancellationDialog from "../../components/ExternalCancellationDialog";
import { cancellationActions } from "../../components/shipmentDecisions";
import { DP_PATHS, PageHeader, TONE_BADGE, fieldClass, plainStatus, rupees, since, when } from "./deliveryPartnerUi";

const TABS: { value: ShipmentFilter; label: string }[] = [
  { value: "needs_action", label: "Needs action" },
  { value: "on_the_way", label: "On the way" },
  { value: "delivered", label: "Delivered" },
  { value: "closed", label: "Cancelled / Returned" },
  { value: "all", label: "All" },
];
const TAB_VALUES = TABS.map(tab => tab.value);
const PAGE_SIZE = 20;

function Badge({ row }: { row: AdminShipmentRow }) {
  const status = plainStatus(row);
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${TONE_BADGE[status.tone]}`}>{status.label}</span>;
}

/** Side panel with the full story of one shipment and the decisions that apply. */
function ShipmentPanel({ row, onClose, onDecide, onResolve, onResync, resyncing, onRetry, retrying }: {
  row: AdminShipmentRow;
  onClose: () => void;
  onDecide: (options: { actions: ExternalCancellationAction[]; context: string }) => void;
  onResolve: () => void;
  onResync: () => void;
  resyncing: boolean;
  onRetry: () => void;
  retrying: boolean;
}) {
  const ext = row.external;
  const decisions = cancellationActions(row);
  // A failed booking never reached Adloggs as an order, so it may be retried once the cause is fixed.
  const failedBooking = row.bookingIntent?.state === "FAILED" && !!ext && !ext.orderUuid && row.status === "READY_FOR_PICKUP";
  // Still retrying automatically: show why, and allow the next attempt to run now.
  const retryingBooking = row.bookingIntent?.state === "RETRYABLE_FAILURE" && !!ext && !ext.orderUuid && row.status === "READY_FOR_PICKUP";
  const [confirmRetry, setConfirmRetry] = useState(false);
  const steps = [
    ...(row.timeline ?? []).map(step => ({ at: step.at, label: step.label, source: "Hello Local" })),
    ...(ext?.providerEvents ?? []).map(step => ({ at: step.at, label: step.label, source: "Adloggs" })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={`Shipment ${row.shipmentNumber}`}
        className="h-full w-full max-w-md overflow-y-auto bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-neutral-200 bg-white px-5 py-4">
          <div>
            <p className="font-mono text-xs text-neutral-500">{row.shipmentNumber}</p>
            <h2 className="text-base font-bold text-neutral-900">
              {row.order ? <>Order <Link to={`/admin/orders/${row.order.id}`} className="text-rose-700 hover:underline">{row.order.orderNumber}</Link></> : "Parent order missing"}
            </h2>
            <p className="text-xs text-neutral-500">{row.seller.storeName || row.seller.id}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-neutral-100 text-neutral-400">✕</button>
        </div>

        <div className="space-y-5 px-5 py-4 text-sm">
          <div className="flex flex-wrap items-center gap-2"><Badge row={row} />
            {row.deliveryProvider === "IN_HOUSE" && <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold text-neutral-600">In-house delivery</span>}
          </div>

          {(ext?.outcomeUnknown || decisions || failedBooking || (row.order && (row.attention || row.syncPending))) && (
            <section className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-red-800">Your decision is needed</h3>
              {failedBooking && (
                <div>
                  <p className="text-xs text-red-900">The booking with Adloggs failed, so no rider is coming yet.</p>
                  {row.bookingIntent?.lastError && (
                    <p className="mt-1 rounded-lg bg-white/70 px-2 py-1.5 text-[11px] text-red-800 break-words"><span className="font-semibold">Reason: </span>{row.bookingIntent.lastError}</p>
                  )}
                  <p className="mt-1 text-[11px] text-red-900">Fix the cause first (for example the store's details), then retry. Adloggs has no order for it, so it cannot be booked twice.</p>
                  {confirmRetry ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" onClick={() => { setConfirmRetry(false); onRetry(); }} disabled={retrying}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
                        {retrying ? "Retrying…" : "Yes, book with Adloggs again"}
                      </button>
                      <button type="button" onClick={() => setConfirmRetry(false)} className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700">Cancel</button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setConfirmRetry(true)} disabled={retrying}
                      className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                      Retry booking
                    </button>
                  )}
                </div>
              )}
              {ext?.outcomeUnknown && (
                <div>
                  <p className="text-xs text-red-900">We asked Adloggs to book this delivery but never got a clear answer. Check the Adloggs dashboard before doing anything, so it is not booked twice.</p>
                  <button type="button" onClick={onResolve} className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">
                    {ext.rebookRequested ? "Approve rebooking" : "Resolve booking"}
                  </button>
                </div>
              )}
              {decisions && (
                <div>
                  <p className="text-xs text-red-900">{decisions.context}</p>
                  <button type="button" onClick={() => onDecide(decisions)} className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50">Decide…</button>
                </div>
              )}
              {row.order && (row.attention || row.syncPending) && (
                <div>
                  <p className="text-xs text-red-900">{row.attention?.reason ?? "This order's shipment records are out of date."} Re-sync rebuilds them from the order; it changes no money.</p>
                  <button type="button" onClick={onResync} disabled={resyncing}
                    className="mt-2 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50">
                    {resyncing ? "Re-syncing…" : "Re-sync"}
                  </button>
                </div>
              )}
            </section>
          )}

          {retryingBooking && (
            <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800">Booking is being retried</h3>
              <p className="text-xs text-amber-900">Adloggs couldn't take this booking yet. We keep trying automatically; nothing is booked twice.</p>
              {row.bookingIntent?.lastError && (
                <p className="rounded-lg bg-white/70 px-2 py-1.5 text-[11px] text-amber-900 break-words"><span className="font-semibold">Last answer: </span>{row.bookingIntent.lastError}</p>
              )}
              <button type="button" onClick={onRetry} disabled={retrying}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50">
                {retrying ? "Trying…" : "Try again now"}
              </button>
            </section>
          )}

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500">Timeline</h3>
            {steps.length ? (
              <ol className="mt-2 space-y-2 border-l-2 border-neutral-200 pl-4">
                {steps.map((step, index) => (
                  <li key={`${step.at}-${index}`} className="relative">
                    <span className="absolute -left-[1.3rem] top-1.5 h-2.5 w-2.5 rounded-full bg-rose-500" aria-hidden="true" />
                    <p className="text-sm text-neutral-900">{step.label}</p>
                    <p className="text-[11px] text-neutral-500">{when(step.at)} · {step.source}</p>
                  </li>
                ))}
              </ol>
            ) : <p className="mt-1 text-xs text-neutral-500">No steps recorded yet.</p>}
          </section>

          {ext && (
            <section>
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500">Adloggs</h3>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                <dt className="text-neutral-500">Adloggs status</dt><dd>{ext.providerStatusLabel ?? (ext.orderUuid ? "Booked" : "Not booked yet")}</dd>
                <dt className="text-neutral-500">Adloggs order id</dt><dd className="font-mono break-all">{ext.orderUuid ?? "—"}</dd>
                <dt className="text-neutral-500">Our reference</dt><dd className="font-mono break-all">{ext.partnerOrderId ?? "—"}</dd>
                {ext.riderName && <><dt className="text-neutral-500">Rider</dt><dd>{ext.riderName}</dd></>}
                {ext.bookedAt && <><dt className="text-neutral-500">Booked</dt><dd>{when(ext.bookedAt)}</dd></>}
                <dt className="text-neutral-500">Cash to collect</dt><dd>{typeof ext.codAmount === "number" ? rupees(ext.codAmount) : "—"}</dd>
                {(ext.estimatedProviderCost !== null || ext.providerBookingFee !== null) && (
                  <><dt className="text-neutral-500">Adloggs charge</dt><dd>Est. {ext.estimatedProviderCost === null ? "?" : rupees(ext.estimatedProviderCost)} · fee {ext.providerBookingFee === null ? "?" : rupees(ext.providerBookingFee)}</dd></>
                )}
                {ext.lastStatusSyncAt && <><dt className="text-neutral-500">Last update</dt><dd>{when(ext.lastStatusSyncAt)}</dd></>}
              </dl>
              {ext.trackUrl && (
                <a href={ext.trackUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-xs font-semibold text-rose-700 hover:underline">
                  Track on Adloggs ↗
                </a>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}

/** Delivery Partner → Shipments: simple tabs, plain statuses and a detail panel. */
export default function DeliveryPartnerShipments() {
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab") as ShipmentFilter | null;
  const tab: ShipmentFilter = tabParam && TAB_VALUES.includes(tabParam) ? tabParam : "on_the_way";
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<AdminShipmentRow[]>([]);
  const [pagination, setPagination] = useState({ pages: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminShipmentRow | null>(null);
  const [resolving, setResolving] = useState<AdminShipmentRow | null>(null);
  const [deciding, setDeciding] = useState<{ row: AdminShipmentRow; actions: ExternalCancellationAction[]; context: string } | null>(null);
  const [resyncing, setResyncing] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await getAdminShipments({ filter: tab, page, limit: PAGE_SIZE, ...(query ? { q: query } : {}) });
      setRows(response.data);
      setPagination({ pages: response.pagination.pages, total: response.pagination.total });
      setSelected(current => (current ? response.data.find(row => row.id === current.id) ?? current : null));
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Could not load shipments.");
    } finally {
      setLoading(false);
    }
  }, [tab, page, query]);

  useEffect(() => { void load(); }, [load]);

  const selectTab = (value: ShipmentFilter) => {
    setPage(1);
    setParams(previous => { const next = new URLSearchParams(previous); next.set("tab", value); return next; }, { replace: true });
  };

  const resync = async (row: AdminShipmentRow) => {
    if (!row.order || resyncing) return;
    setResyncing(true);
    try {
      const response = await reconcileOrderShipments(row.order.id);
      showToast(response.message, "success");
      void load();
    } catch (err: any) {
      showToast(err?.response?.data?.message || err?.message || "Re-sync failed.", "error");
    } finally {
      setResyncing(false);
    }
  };

  const retryBooking = async (row: AdminShipmentRow) => {
    if (retrying) return;
    setRetrying(true);
    try {
      const response = await retryAdloggsBooking(row.id, row.bookingIntent?.state === "RETRYABLE_FAILURE"
        ? "Try now from Delivery Partner → Shipments." : "Retry from Delivery Partner → Shipments after fixing the cause.");
      showToast(response.message, "success");
      void load();
    } catch (err: any) {
      showToast(err?.response?.data?.message || err?.message || "Could not retry the booking.", "error");
    } finally {
      setRetrying(false);
    }
  };

  const emptyText = query ? "No shipments match this search." : tab === "needs_action" ? "Nothing needs your decision. 🎉" : "No shipments here yet.";

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader title="Shipments" subtitle="Every delivery, in plain words. Click a row for its timeline and any decision it needs." crumb="Shipments" />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Shipment tabs">
          {TABS.map(option => (
            <button key={option.value} type="button" role="tab" aria-selected={tab === option.value} onClick={() => selectTab(option.value)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${tab === option.value ? "border-rose-600 bg-rose-600 text-white" : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"}`}>
              {option.label}
            </button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setPage(1); setQuery(search.trim()); }}>
          <input className={`${fieldClass} sm:w-64`} placeholder="Search order or shipment number" aria-label="Search order or shipment number"
            maxLength={40} value={search} onChange={e => setSearch(e.target.value)} />
          <button type="submit" className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700">Search</button>
          {query && <button type="button" onClick={() => { setSearch(""); setQuery(""); setPage(1); }} className="rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-700">Clear</button>}
        </form>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-neutral-200/80 overflow-x-auto">
        {error ? (
          <div className="p-4 text-sm text-red-700">{error} <button type="button" onClick={() => void load()} className="underline font-semibold">Retry</button></div>
        ) : (
          <table className="min-w-full text-xs sm:text-sm">
            <thead className="bg-neutral-50 text-neutral-600 text-left text-xs">
              <tr>
                {["Order", "Store", "Status", "Since", "Cash to collect", ""].map(header => (
                  <th key={header} className="px-4 py-2.5 font-semibold whitespace-nowrap">{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && !rows.length ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-neutral-500">Loading…</td></tr>
              ) : !rows.length ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-neutral-500">{emptyText}</td></tr>
              ) : rows.map(row => (
                <tr key={row.id} onClick={() => setSelected(row)} className="border-t border-neutral-100 hover:bg-rose-50/40 cursor-pointer">
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="font-semibold text-neutral-900">{row.order?.orderNumber ?? "—"}</span>
                    <span className="block font-mono text-[10px] text-neutral-400">{row.shipmentNumber}</span>
                  </td>
                  <td className="px-4 py-2.5">{row.seller.storeName || "—"}</td>
                  <td className="px-4 py-2.5"><Badge row={row} /></td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-neutral-600">{since(row.statusChangedAt ?? row.createdAt)}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{typeof row.external?.codAmount === "number" ? rupees(row.external.codAmount) : "—"}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button type="button" onClick={e => { e.stopPropagation(); setSelected(row); }}
                      className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-semibold text-neutral-700 hover:bg-neutral-50">Details</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-600">
        <span>{pagination.total} shipment{pagination.total === 1 ? "" : "s"} · <Link to={DP_PATHS.advanced} className="font-semibold text-rose-700 hover:underline">Advanced view (all filters)</Link></span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(p => p - 1)} className="rounded-lg border border-neutral-300 px-3 py-1.5 disabled:opacity-50">Previous</button>
          <span>Page {pagination.pages ? page : 0} of {pagination.pages}</span>
          <button type="button" disabled={page >= pagination.pages || loading} onClick={() => setPage(p => p + 1)} className="rounded-lg border border-neutral-300 px-3 py-1.5 disabled:opacity-50">Next</button>
        </div>
      </div>

      {selected && (
        <ShipmentPanel
          key={selected.id}
          row={selected}
          onClose={() => setSelected(null)}
          onResolve={() => setResolving(selected)}
          onDecide={options => setDeciding({ row: selected, ...options })}
          onResync={() => void resync(selected)}
          resyncing={resyncing}
          onRetry={() => void retryBooking(selected)}
          retrying={retrying}
        />
      )}
      {deciding && (
        <ExternalCancellationDialog
          shipmentId={deciding.row.id}
          shipmentNumber={deciding.row.shipmentNumber}
          actions={deciding.actions}
          context={deciding.context}
          onClose={() => setDeciding(null)}
          onDone={(message, success) => { showToast(message, success ? "success" : "error"); setDeciding(null); void load(); }}
        />
      )}
      {resolving && (
        <ResolveBookingOutcomeDialog
          shipmentId={resolving.id}
          shipmentNumber={resolving.shipmentNumber}
          partnerOrderId={resolving.external?.partnerOrderId ?? null}
          rebookRequested={Boolean(resolving.external?.rebookRequested)}
          onClose={() => setResolving(null)}
          onDone={(message, success) => { showToast(message, success ? "success" : "error"); setResolving(null); void load(); }}
        />
      )}
    </div>
  );
}
