import { useEffect, useRef, useState } from "react";
import { useJsApiLoader } from "@react-google-maps/api";
import { GOOGLE_MAPS_PLACES_LIBRARIES, reverseGeocode } from "../../../utils/googleGeocode";
import { getSellerProfile, updateSellerPickupProfile } from "../../../services/api/auth/sellerAuthService";
import { useToast } from "../../../context/ToastContext";
import { SellerCard } from "./common/SellerCard";
import { SellerFormField } from "./common/SellerFormField";
import { SellerButton } from "./common/SellerButton";
import { DELIVERY_CATEGORY_HINT, DELIVERY_CATEGORY_MAX_LENGTH, DELIVERY_CATEGORY_SUGGESTIONS, normalizeDeliveryCategory, PICKUP_DETAILS_SAVED_EVENT } from "../../../utils/deliveryCategory";
const inputClass = "w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs sm:text-sm text-slate-900 outline-none focus:border-purple-600 min-h-[42px]";

/**
 * Pickup details our external delivery partner needs to collect orders from
 * the store. Saved separately from the main settings form (no nested form).
 */
interface SellerPickupDetailsCardProps {
  /** The store's map pin from the Map & Delivery Radius form (may be unsaved). */
  storeLatitude?: string | number;
  storeLongitude?: string | number;
}

const coordinate = (value: unknown) => {
  const number = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(number) && number !== 0 ? number : null;
};

export default function SellerPickupDetailsCard({ storeLatitude, storeLongitude }: SellerPickupDetailsCardProps = {}) {
  const { showToast } = useToast();
  // Same loader options as the store map on this page, so the script is shared.
  const { isLoaded: mapsReady } = useJsApiLoader({
    id: "google-map-script",
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "",
    libraries: GOOGLE_MAPS_PLACES_LIBRARIES,
  });
  const [filling, setFilling] = useState(false);
  const [autoFilled, setAutoFilled] = useState(false);
  const autoFillTried = useRef(false);
  const lat = coordinate(storeLatitude);
  const lng = coordinate(storeLongitude);
  const [pickupPincode, setPincode] = useState("");
  const [pickupState, setState] = useState("");
  const [adloggsOrderCategory, setCategory] = useState<string>("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getSellerProfile()
      .then(response => {
        const seller = response?.data ?? {};
        if (!active) return;
        setPincode(seller.pickupPincode ?? "");
        setState(seller.pickupState ?? "");
        setCategory(seller.adloggsOrderCategory ?? "");
      })
      .catch(() => undefined)
      .finally(() => active && setLoaded(true));
    return () => { active = false; };
  }, []);

  /** Fills pincode and state from the store's map pin. `onlyEmpty` never overwrites what the seller typed. */
  const fillFromStorePin = async (onlyEmpty: boolean) => {
    if (lat === null || lng === null) return false;
    setFilling(true);
    try {
      const found = await reverseGeocode(lat, lng);
      if (!found || (!found.pincode && !found.state)) {
        if (!onlyEmpty) showToast("Could not find the pincode for this map location. Please type it in.", "error");
        return false;
      }
      const pincode = /^[1-9][0-9]{5}$/.test(found.pincode) ? found.pincode : "";
      setPincode(previous => (onlyEmpty && previous ? previous : pincode || previous));
      setState(previous => (onlyEmpty && previous.trim() ? previous : found.state || previous));
      setAutoFilled(true);
      return true;
    } finally {
      setFilling(false);
    }
  };

  // First visit: if nothing is saved yet, suggest pincode and state from the store pin (not saved until "Save").
  useEffect(() => {
    if (!loaded || !mapsReady || autoFillTried.current || lat === null || lng === null) return;
    autoFillTried.current = true;
    if (!pickupPincode && !pickupState.trim()) void fillFromStorePin(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, mapsReady, lat, lng]);

  const pincodeValid = /^[1-9][0-9]{5}$/.test(pickupPincode);
  const category = normalizeDeliveryCategory(adloggsOrderCategory);
  const canSave = pincodeValid && pickupState.trim().length > 0 && !!category;

  const save = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await updateSellerPickupProfile({ pickupPincode, pickupState: pickupState.trim(), adloggsOrderCategory: category! });
      showToast(response.message || "Pickup details saved.", "success");
      window.dispatchEvent(new Event(PICKUP_DETAILS_SAVED_EVENT));
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Could not save pickup details.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SellerCard title="Pickup details for delivery partner" subtitle="Used when your orders are collected by our delivery partner.">
      {!loaded ? (
        <p className="text-xs text-slate-500">Loading…</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">
              {autoFilled
                ? "Pincode and state were filled from your store's map pin. Please check them, then save."
                : "Tip: fill pincode and state automatically from your store's map pin above."}
            </p>
            <button
              type="button"
              onClick={() => void fillFromStorePin(false)}
              disabled={filling || !mapsReady || lat === null || lng === null}
              className="rounded-lg border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-bold text-purple-700 hover:bg-purple-100 disabled:opacity-50"
            >
              {filling ? "Filling…" : "Fill from store map pin"}
            </button>
          </div>
          <SellerFormField label="Pickup pincode">
            <input className={inputClass} inputMode="numeric" maxLength={6} value={pickupPincode}
              onChange={e => setPincode(e.target.value.replace(/\D/g, ""))} aria-invalid={!!pickupPincode && !pincodeValid} />
            {!!pickupPincode && !pincodeValid && <p className="mt-1 text-[11px] text-red-600">Enter a 6-digit pincode.</p>}
          </SellerFormField>
          <SellerFormField label="Pickup state">
            <input className={inputClass} maxLength={100} value={pickupState} onChange={e => setState(e.target.value)} placeholder="e.g. Tamil Nadu" />
          </SellerFormField>
          <SellerFormField label="What you sell">
            <input className={inputClass} list="seller-delivery-categories" maxLength={DELIVERY_CATEGORY_MAX_LENGTH} value={adloggsOrderCategory}
              onChange={e => setCategory(e.target.value)} placeholder="e.g. Grocery, Jewellery & Accessories"
              aria-invalid={!!adloggsOrderCategory.trim() && !category} aria-describedby="seller-delivery-category-hint" />
            <datalist id="seller-delivery-categories">
              {DELIVERY_CATEGORY_SUGGESTIONS.map(option => <option key={option} value={option} />)}
            </datalist>
            <p id="seller-delivery-category-hint" className={`mt-1 text-[11px] ${adloggsOrderCategory.trim() && !category ? "text-red-600" : "text-slate-400"}`}>
              {adloggsOrderCategory.trim() && !category ? "Use 2–60 characters of plain text." : DELIVERY_CATEGORY_HINT}
            </p>
          </SellerFormField>
          {error && <p role="alert" className="md:col-span-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
          <div className="md:col-span-3 flex justify-end">
            <SellerButton type="button" variant="primary" disabled={!canSave || saving} isLoading={saving} onClick={() => void save()}>
              Save pickup details
            </SellerButton>
          </div>
        </div>
      )}
    </SellerCard>
  );
}
