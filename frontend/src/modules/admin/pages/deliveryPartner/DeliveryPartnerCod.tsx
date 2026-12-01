import { useCallback, useEffect, useState } from "react";
import { getAdloggsOverview, type AdloggsOverview } from "../../../../services/api/admin/adminAdloggsService";
import CodRemittanceCard from "../../components/CodRemittanceCard";
import { PageHeader, StatTile, rupees } from "./deliveryPartnerUi";

/** Delivery Partner → COD Money: cash Adloggs riders collected, and what has reached Hello Local. */
export default function DeliveryPartnerCod() {
  const [overview, setOverview] = useState<AdloggsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setOverview((await getAdloggsOverview()).data);
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Could not load COD totals.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const cod = overview?.cod;
  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader title="COD Money" subtitle="Cash collected by Adloggs riders. Sellers are paid only after you confirm the money reached Hello Local." crumb="COD Money" />
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error} <button type="button" onClick={() => void load()} className="underline font-semibold">Retry</button></div>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatTile label={`Not received yet${cod ? ` (${cod.pendingOrders} order${cod.pendingOrders === 1 ? "" : "s"})` : ""}`} value={cod ? rupees(cod.pendingAmount) : "–"} tone={cod?.pendingOrders ? "amber" : undefined} />
        <StatTile label="Orders to check (amount unknown or a problem)" value={cod ? cod.pendingWithProblem : "–"} tone={cod?.pendingWithProblem ? "red" : undefined} />
        <StatTile label={`Received this month${cod ? ` (${cod.receivedThisMonth.orders} order${cod.receivedThisMonth.orders === 1 ? "" : "s"})` : ""}`} value={cod ? rupees(cod.receivedThisMonth.amount) : "–"} tone={cod?.receivedThisMonth.orders ? "green" : undefined} />
      </div>
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        How it works: after delivery, Adloggs sends the collected cash to Hello Local. Check your bank or the Adloggs COD settlement page,
        then press <span className="font-semibold">Money received</span> for that order. Only then are the sellers paid, once.
      </div>
      <CodRemittanceCard alwaysShow onChanged={() => void load()} />
    </div>
  );
}
