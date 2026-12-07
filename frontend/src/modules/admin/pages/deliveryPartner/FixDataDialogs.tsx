import { useEffect, useState, type ReactNode } from "react";
import { SHIPPING_WEIGHT_HINT, shippingWeightWarning } from "../../../../utils/shippingWeight";
import { useToast } from "../../../../context/ToastContext";
import {
  getAdloggsReadiness,
  getProductsMissingWeight,
  setProductShippingWeight,
  updateSellerPickupDetails,
  type AdloggsDataReadiness,
  type ProductMissingWeight,
} from "../../../../services/api/admin/adminAdloggsService";
import { fieldClass } from "./deliveryPartnerUi";
import { DELIVERY_CATEGORY_MAX_LENGTH, DELIVERY_CATEGORY_SUGGESTIONS, normalizeDeliveryCategory } from "../../../../utils/deliveryCategory";

const PINCODE = /^[1-9][0-9]{5}$/;
const errorText = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;

function Dialog({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-neutral-900">{title}</h2>
            <p className="mt-0.5 text-xs text-neutral-500">{subtitle}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-neutral-100 text-neutral-400">✕</button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

type StoreRow = AdloggsDataReadiness["sellers"]["examples"][number];

function StoreEditor({ store, onSaved }: { store: StoreRow; onSaved: () => void }) {
  const { showToast } = useToast();
  const [pincode, setPincode] = useState(store.current?.pickupPincode ?? "");
  const [state, setState] = useState(store.current?.pickupState ?? "");
  const [category, setCategory] = useState(store.current?.adloggsOrderCategory ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const normalizedCategory = normalizeDeliveryCategory(category);
  const complete = PINCODE.test(pincode) && state.trim().length > 0 && !!normalizedCategory;

  const save = async () => {
    if (!complete || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await updateSellerPickupDetails(store.id, { pickupPincode: pincode, pickupState: state.trim(), adloggsOrderCategory: normalizedCategory! });
      showToast(response.message || "Pickup details saved.", "success");
      onSaved();
    } catch (err: any) {
      setError(errorText(err, "Could not save pickup details."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="rounded-xl border border-neutral-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-neutral-900">{store.storeName || "Unnamed store"}</span>
        <span className="text-[11px] text-red-700">Missing: {store.missing.join(", ")}</span>
      </div>
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-[1fr_1.3fr_1.3fr_auto] gap-2">
        <input className={fieldClass} inputMode="numeric" maxLength={6} placeholder="Pincode" aria-label="Pickup pincode"
          value={pincode} onChange={e => setPincode(e.target.value.replace(/\D/g, ""))} />
        <input className={fieldClass} maxLength={100} placeholder="State, e.g. Madhya Pradesh" aria-label="Pickup state"
          value={state} onChange={e => setState(e.target.value)} />
        <input className={fieldClass} list="dp-delivery-categories" maxLength={DELIVERY_CATEGORY_MAX_LENGTH} placeholder="Goods category, e.g. Grocery"
          aria-label="Goods category" value={category} onChange={e => setCategory(e.target.value)} />
        <button type="button" onClick={() => void save()} disabled={!complete || saving}
          className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {!!pincode && !PINCODE.test(pincode) && <p className="mt-1 text-[11px] text-red-600">Enter a 6-digit pincode.</p>}
      {!!category.trim() && !normalizedCategory && <p className="mt-1 text-[11px] text-red-600">Goods category: use 2–60 characters of plain text.</p>}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </li>
  );
}

/** Stores the delivery partner cannot pick up from yet. Saved one store at a time. */
export function PickupDetailsDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [stores, setStores] = useState<StoreRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const response = await getAdloggsReadiness();
      setStores(response.data.sellers.examples);
      setTotal(response.data.sellers.missingPickupDetails);
      setError(null);
    } catch (err: any) {
      setError(errorText(err, "Could not load stores."));
    }
  };
  useEffect(() => { void load(); }, []);

  return (
    <Dialog title="Store pickup details" subtitle="Adloggs needs a pincode, state and goods category (any text, e.g. Grocery) to collect orders from each store." onClose={onClose}>
      {error ? (
        <p className="text-sm text-red-700">{error} <button type="button" className="underline font-semibold" onClick={() => void load()}>Retry</button></p>
      ) : stores === null ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : !stores.length ? (
        <p className="text-sm text-green-700 font-semibold">All stores have pickup details. 🎉</p>
      ) : (
        <>
          <ul className="space-y-2">
            {stores.map(store => <StoreEditor key={store.id} store={store} onSaved={() => { onChanged(); void load(); }} />)}
          </ul>
          <datalist id="dp-delivery-categories">
            {DELIVERY_CATEGORY_SUGGESTIONS.map(option => <option key={option} value={option} />)}
          </datalist>
          {total > stores.length && <p className="mt-2 text-xs text-neutral-500">Showing {stores.length} of {total}. Save these to see the rest.</p>}
        </>
      )}
      <p className="mt-3 text-[11px] text-neutral-400">The store address and phone come from the store's own settings (or Admin Store Settings for the admin store).</p>
    </Dialog>
  );
}

function WeightEditor({ product, onSaved }: { product: ProductMissingWeight; onSaved: () => void }) {
  const { showToast } = useToast();
  const [kg, setKg] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(kg);
  const valid = kg.trim() !== "" && Number.isFinite(value) && value >= 0.001 && value <= 1000;

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await setProductShippingWeight(product.id, value);
      showToast(response.message || "Shipping weight saved.", "success");
      onSaved();
    } catch (err: any) {
      setError(errorText(err, "Could not save the weight."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 p-2.5">
      {product.image
        ? <img src={product.image} alt="" className="w-10 h-10 rounded-lg object-cover border border-neutral-200" loading="lazy" />
        : <div className="w-10 h-10 rounded-lg bg-neutral-100" />}
      <div className="flex-1 min-w-[10rem]">
        <p className="text-sm font-semibold text-neutral-900">{product.productName}</p>
        <p className="text-[11px] text-neutral-500">{product.storeName}</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative">
          <input className={`${fieldClass} w-28 pr-8`} type="number" min="0.001" max="1000" step="0.001" inputMode="decimal"
            placeholder="0.5" aria-label={`Shipping weight for ${product.productName} in kg`} value={kg} onChange={e => setKg(e.target.value)} />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400">kg</span>
        </div>
        <button type="button" onClick={() => void save()} disabled={!valid || saving}
          className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {shippingWeightWarning(kg) && <p role="alert" className="w-full rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800">{shippingWeightWarning(kg)}</p>}
      {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
    </li>
  );
}

/** Products Adloggs cannot book yet because they have no shipping weight. */
export function ShippingWeightDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [products, setProducts] = useState<ProductMissingWeight[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const response = await getProductsMissingWeight();
      setProducts(response.data);
      setError(null);
    } catch (err: any) {
      setError(errorText(err, "Could not load products."));
    }
  };
  useEffect(() => { void load(); }, []);

  return (
    <Dialog title="Product shipping weights" subtitle="Weight of one packed unit, in kg (e.g. 0.5 for 500 g). Adloggs uses it to book the right vehicle, and takes at most 15 kg per order." onClose={onClose}>
      {error ? (
        <p className="text-sm text-red-700">{error} <button type="button" className="underline font-semibold" onClick={() => void load()}>Retry</button></p>
      ) : products === null ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : !products.length ? (
        <p className="text-sm text-green-700 font-semibold">All active products have a shipping weight. 🎉</p>
      ) : (
        <ul className="space-y-2">
          {products.map(product => (
            <WeightEditor key={product.id} product={product} onSaved={() => { onChanged(); setProducts(list => (list ?? []).filter(row => row.id !== product.id)); }} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}
