import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  getAdloggsOverview,
  getAdloggsReadiness,
  getAdloggsStatus,
  testAdloggsConnectivity,
  type AdloggsAdminStatus,
  type AdloggsDataReadiness,
  type AdloggsOverview,
} from "../../../../services/api/admin/adminAdloggsService";
import { DP_PATHS, PageHeader, StatTile, rupees, since, splitBlockers } from "./deliveryPartnerUi";
import { PickupDetailsDialog, ShippingWeightDialog } from "./FixDataDialogs";

/** Automatic connectivity/wallet re-check interval (the check only reads the wallet; it books nothing). */
const AUTO_CHECK_MS = 10 * 60 * 1000;
/** Below this the wallet cannot pay for even one typical delivery (about ₹65–₹85 when checked live). */
const LOW_WALLET_RUPEES = 100;
const ADLOGGS_DASHBOARD_URL = "https://platform.adloggs.com";

type Health = { tone: "green" | "red" | "neutral"; title: string; detail: string };

function healthOf(status: AdloggsAdminStatus | null, checking: boolean): Health {
  if (!status) return { tone: "neutral", title: "Loading Adloggs status…", detail: "" };
  const { action } = splitBlockers(status.capabilities.blockers);
  if (!status.capabilities.productionActivationEligible) {
    return { tone: "red", title: "Adloggs is not ready for customer orders", detail: action[0] ?? "Open Setup & Health for details." };
  }
  if (checking && !status.connectivity.lastCheckedAt) return { tone: "neutral", title: "Checking Adloggs…", detail: "" };
  if (status.connectivity.lastCheckedAt && !status.connectivity.verified) {
    return {
      tone: "red",
      title: "Adloggs can't be reached right now",
      detail: `New orders wait and retry automatically. ${status.connectivity.lastError ?? ""}`.trim(),
    };
  }
  const balance = status.wallet?.state === "VERIFIED" && status.wallet.balance !== undefined ? Number(status.wallet.balance) : null;
  if (balance !== null && Number.isFinite(balance) && balance <= 0) {
    return { tone: "red", title: "Adloggs wallet is empty: new bookings will fail", detail: "Top up the wallet in your Adloggs dashboard. Waiting orders then book automatically." };
  }
  return { tone: "green", title: "Deliveries are working normally", detail: "" };
}

const HEALTH_STYLE = {
  green: "border-green-200 bg-green-50 text-green-900",
  red: "border-red-200 bg-red-50 text-red-900",
  neutral: "border-neutral-200 bg-white text-neutral-700",
};

export default function DeliveryPartnerOverview() {
  const [status, setStatus] = useState<AdloggsAdminStatus | null>(null);
  const [overview, setOverview] = useState<AdloggsOverview | null>(null);
  const [readiness, setReadiness] = useState<AdloggsDataReadiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [dialog, setDialog] = useState<"pickup" | "weight" | null>(null);
  const [recheckingWallet, setRecheckingWallet] = useState(false);
  const autoChecked = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [statusResponse, overviewResponse, readinessResponse] = await Promise.all([
        getAdloggsStatus(), getAdloggsOverview(), getAdloggsReadiness().catch(() => null),
      ]);
      setStatus(statusResponse.data);
      setOverview(overviewResponse.data);
      setReadiness(readinessResponse?.data ?? null);
      setError(null);
      return statusResponse.data;
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Could not load the delivery partner overview.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  /** Re-checks Adloggs (wallet read) when the last check is missing or older than 10 minutes. */
  const autoCheck = useCallback(async (current: AdloggsAdminStatus | null) => {
    if (!current?.capabilities.apiAccessAllowed || autoChecked.current) return;
    const last = current.connectivity.lastCheckedAt ? new Date(current.connectivity.lastCheckedAt).getTime() : 0;
    if (Date.now() - last < AUTO_CHECK_MS) return;
    autoChecked.current = true;
    setChecking(true);
    try {
      await testAdloggsConnectivity();
      const fresh = await getAdloggsStatus();
      setStatus(fresh.data);
    } catch {
      // The status line keeps showing the last known result.
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void load().then(current => autoCheck(current));
  }, [load, autoCheck]);

  /** Read the wallet again now (e.g. right after a top-up). Reads only; books nothing. */
  const recheckWallet = async () => {
    if (recheckingWallet) return;
    setRecheckingWallet(true);
    try {
      await testAdloggsConnectivity();
      setStatus((await getAdloggsStatus()).data);
    } catch {
      // The line keeps the last known balance.
    } finally {
      setRecheckingWallet(false);
    }
  };

  const health = healthOf(status, checking);
  const counts = overview?.shipments;
  const blockers = status ? splitBlockers(status.capabilities.blockers) : { action: [], info: [] };
  const wallet = status?.wallet;

  const todos: { key: string; text: string; tone: "red" | "amber" | "neutral"; action: JSX.Element }[] = [];
  const linkButton = (to: string, label: string) => (
    <Link to={to} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 whitespace-nowrap">{label}</Link>
  );
  const fixButton = (which: "pickup" | "weight") => (
    <button type="button" onClick={() => setDialog(which)}
      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap">Fix</button>
  );
  // Adloggs charges every booking (COD too) to this wallet: empty = every booking is refused.
  const walletBalance = wallet?.state === "VERIFIED" && wallet.balance !== undefined ? Number(wallet.balance) : null;
  if (walletBalance !== null && Number.isFinite(walletBalance) && walletBalance < LOW_WALLET_RUPEES) {
    todos.push({
      key: "wallet",
      tone: "red",
      text: walletBalance <= 0
        ? `Adloggs wallet is ₹0, bookings will fail. Top up now (checked ${since(wallet?.retrievedAt)} ago).`
        : `Adloggs wallet is low (${rupees(walletBalance)}), bookings will fail once it runs out. Top up now (checked ${since(wallet?.retrievedAt)} ago).`,
      action: (
        <span className="flex gap-2">
          <a href={ADLOGGS_DASHBOARD_URL} target="_blank" rel="noopener noreferrer"
            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap">Open Adloggs ↗</a>
          <button type="button" onClick={() => void recheckWallet()} disabled={recheckingWallet}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 whitespace-nowrap">
            {recheckingWallet ? "Checking…" : "Re-check"}
          </button>
        </span>
      ),
    });
  }
  if (counts?.needsAction) {
    todos.push({ key: "action", tone: "red", text: `${counts.needsAction} shipment${counts.needsAction === 1 ? " needs" : "s need"} a decision from you`,
      action: linkButton(`${DP_PATHS.shipments}?tab=needs_action`, "Review") });
  }
  if (readiness?.sellers.missingPickupDetails) {
    const n = readiness.sellers.missingPickupDetails;
    todos.push({ key: "pickup", tone: "amber", text: `${n} store${n === 1 ? " has" : "s have"} no pickup pincode, state or goods category`, action: fixButton("pickup") });
  }
  if (readiness?.products.missingShippingWeight) {
    const n = readiness.products.missingShippingWeight;
    todos.push({ key: "weight", tone: "amber", text: `${n} product${n === 1 ? " has" : "s have"} no shipping weight`, action: fixButton("weight") });
  }
  if (overview?.cod.pendingOrders) {
    todos.push({ key: "cod", tone: "neutral",
      text: `${rupees(overview.cod.pendingAmount)} cash collected by Adloggs is not confirmed as received yet (${overview.cod.pendingOrders} order${overview.cod.pendingOrders === 1 ? "" : "s"})`,
      action: linkButton(DP_PATHS.cod, "View") });
  }
  // When not ready, the first problem is already the headline above.
  const setupItems = status?.capabilities.productionActivationEligible ? blockers.action : blockers.action.slice(1);
  setupItems.forEach((text, index) => {
    todos.push({ key: `setup-${index}`, tone: "red", text: `Setup: ${text}`, action: linkButton(DP_PATHS.setup, "Open setup") });
  });

  const tile = (to: string, label: string, value: number | undefined, tone?: "red" | "green") => (
    <Link to={to} className="block rounded-xl transition-shadow hover:shadow-md focus:outline-none focus:ring-2 focus:ring-rose-500/30">
      <StatTile label={label} value={value ?? "–"} tone={value ? tone : undefined} />
    </Link>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        title="Delivery Partner"
        subtitle="Adloggs deliveries at a glance: what is happening now and what needs you."
        crumb="Overview"
        actions={
          <button type="button" onClick={() => void load()} disabled={loading}
            className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50">
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      />

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error} <button type="button" onClick={() => void load()} className="underline font-semibold">Retry</button>
        </div>
      )}

      <section className={`rounded-2xl border p-4 sm:p-5 shadow-sm ${HEALTH_STYLE[health.tone]}`} aria-live="polite">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-base sm:text-lg font-bold">{health.tone === "green" ? "✅ " : health.tone === "red" ? "⚠️ " : ""}{health.title}</p>
            {health.detail && <p className="text-xs sm:text-sm mt-0.5">{health.detail}</p>}
          </div>
          {status && (
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${status.environment === "production" ? "bg-green-600 text-white" : "bg-amber-100 text-amber-800"}`}>
              {status.environment === "production" ? "LIVE" : status.environment ? "TEST" : "NOT SET UP"}
            </span>
          )}
        </div>
        {status && (
          <p className="mt-2 text-[11px] sm:text-xs opacity-80">
            {checking ? "Checking Adloggs now…" : status.connectivity.lastCheckedAt
              ? `${status.connectivity.verified ? "Adloggs reachable" : "Adloggs not reachable"} (checked ${since(status.connectivity.lastCheckedAt)} ago)`
              : "Adloggs not checked yet"}
            {wallet?.state === "VERIFIED" && wallet.balance !== undefined && ` · Wallet ₹${wallet.balance}`}
            {overview && ` · Last status update from Adloggs: ${overview.lastWebhookAt ? `${since(overview.lastWebhookAt)} ago` : "none yet"}`}
          </p>
        )}
      </section>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {tile(`${DP_PATHS.shipments}?tab=on_the_way`, "Store packing", counts?.preparing)}
        {tile(`${DP_PATHS.shipments}?tab=on_the_way`, "Waiting for a rider", counts?.waitingForRider)}
        {tile(`${DP_PATHS.shipments}?tab=on_the_way`, "Rider going to the store", counts?.riderToStore)}
        {tile(`${DP_PATHS.shipments}?tab=on_the_way`, "On the way to customer", counts?.onTheWay)}
        {tile(`${DP_PATHS.shipments}?tab=delivered`, "Delivered today", counts?.deliveredToday, "green")}
        {tile(`${DP_PATHS.shipments}?tab=needs_action`, "Needs your decision", counts?.needsAction, "red")}
      </div>

      <section className="bg-white rounded-2xl shadow-sm border border-neutral-200/80 overflow-hidden" aria-labelledby="dp-todo">
        <div className="bg-rose-700 text-white px-5 py-3.5">
          <h2 id="dp-todo" className="text-sm sm:text-base font-bold tracking-tight">To do</h2>
        </div>
        {loading && !overview ? (
          <p className="p-5 text-sm text-neutral-500">Loading…</p>
        ) : !todos.length ? (
          <p className="p-5 text-sm font-semibold text-green-700">Nothing to do right now. 🎉</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {todos.map(todo => (
              <li key={todo.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <span className="flex items-center gap-2 text-sm text-neutral-800">
                  <span aria-hidden="true" className={`w-2 h-2 rounded-full ${todo.tone === "red" ? "bg-red-500" : todo.tone === "amber" ? "bg-amber-500" : "bg-neutral-400"}`} />
                  {todo.text}
                </span>
                {todo.action}
              </li>
            ))}
          </ul>
        )}
      </section>

      {overview && overview.cod.receivedThisMonth.orders > 0 && (
        <p className="text-xs text-neutral-500">
          COD money received from Adloggs this month: <span className="font-semibold text-neutral-700">{rupees(overview.cod.receivedThisMonth.amount)}</span> ({overview.cod.receivedThisMonth.orders} orders).
        </p>
      )}

      {dialog === "pickup" && <PickupDetailsDialog onClose={() => setDialog(null)} onChanged={() => void load()} />}
      {dialog === "weight" && <ShippingWeightDialog onClose={() => setDialog(null)} onChanged={() => void load()} />}
    </div>
  );
}
