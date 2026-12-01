import { useCallback, useEffect, useState } from "react";
import { confirmCodRemittance, getCodRemittances, type CodRemittanceRow } from "../../../services/api/admin/adminAdloggsService";
import { useToast } from "../../../context/ToastContext";

const rupees = (value: number) => `₹${value.toFixed(2)}`;
const field = "w-full rounded-lg border border-neutral-300 px-2 py-1.5 text-xs";

function RemittanceRow({ row, onConfirmed }: { row: CodRemittanceRow; onConfirmed: () => void }) {
  const { showToast } = useToast();
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const value = Number(amount);
  const differs = amount !== "" && row.expectedAmount !== null && Math.abs(value - row.expectedAmount) > 0.001;
  const canSubmit = row.expectedAmount !== null && value > 0 && reference.trim().length >= 3 && (!differs || note.trim().length >= 10);

  const submit = async () => {
    if (!canSubmit || busy) return;
    if (!window.confirm(`Confirm you received ${rupees(value)} for order ${row.orderNumber}? The sellers will be paid. This cannot be undone.`)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await confirmCodRemittance(row.orderId, { amountReceived: value, reference: reference.trim(), note: note.trim() || undefined });
      showToast(response.message, "success");
      onConfirmed();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Could not confirm the payment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-lg border border-neutral-200 p-3">
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        <span className="font-semibold">Order {row.orderNumber}</span>
        <span>Collected by riders: <span className="font-semibold">{row.expectedAmount === null ? "unknown" : rupees(row.expectedAmount)}</span></span>
      </div>
      <p className="text-[11px] text-neutral-500">{row.shipments.map(s => `${s.shipmentNumber}: ${s.collected === null ? "?" : rupees(s.collected)}`).join(" · ")}</p>
      {row.problem ? (
        <p className="mt-1 text-xs text-red-700">{row.problem}</p>
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
          <input className={field} type="number" min="0" step="0.01" inputMode="decimal" placeholder="Amount received (₹)" aria-label="Amount received"
            value={amount} onChange={e => setAmount(e.target.value)} />
          <input className={field} maxLength={120} placeholder="Bank / settlement reference" aria-label="Payment reference"
            value={reference} onChange={e => setReference(e.target.value)} />
          <button type="button" onClick={() => void submit()} disabled={!canSubmit || busy}
            className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
            {busy ? "Saving…" : "Money received"}
          </button>
          {differs && (
            <input className={`${field} sm:col-span-3`} maxLength={300} placeholder="Why does the amount differ? (required, at least 10 characters)"
              aria-label="Reason for the difference" value={note} onChange={e => setNote(e.target.value)} />
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </li>
  );
}

/**
 * Delivery-partner COD: sellers are paid only after an admin confirms the
 * partner has sent the money. Hidden while nothing is waiting.
 */
export default function CodRemittanceCard({ alwaysShow = false, onChanged }: { alwaysShow?: boolean; onChanged?: () => void } = {}) {
  const [rows, setRows] = useState<CodRemittanceRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await getCodRemittances();
      setRows(response.data ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!rows.length) {
    if (!alwaysShow) return null;
    return (
      <section className="rounded-2xl border border-neutral-200/80 bg-white p-4 shadow-sm">
        <p className="text-sm text-neutral-600">{loaded ? "No cash is waiting: every Adloggs COD order is confirmed as received. 🎉" : "Loading…"}</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="cod-remittance-heading" className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
      <h2 id="cod-remittance-heading" className="text-sm font-bold text-neutral-900">Cash on delivery: waiting for the delivery partner's payment ({rows.length})</h2>
      <p className="text-xs text-neutral-500">Check your bank or the Adloggs COD Settlement page first. Sellers are paid only after you confirm.</p>
      <ul className="mt-3 space-y-2">
        {rows.map(row => <RemittanceRow key={row.orderId} row={row} onConfirmed={() => { void load(); onChanged?.(); }} />)}
      </ul>
    </section>
  );
}
