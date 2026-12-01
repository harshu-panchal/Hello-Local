import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseAddressComponents, reverseGeocode, getDevicePosition, isGoogleMapsReady, APPROXIMATE_ACCURACY_METERS,
} from "../../../frontend/src/utils/googleGeocode";

/** "Use my current location" (checkout) and address auto-fill (seller pickup card, admin store settings). */

const fe = (rel: string) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "frontend", "src", rel), "utf8");
const part = (long_name: string, ...types: string[]) => ({ long_name, short_name: long_name, types });

const INDORE = [
  part("27", "street_number"),
  part("Mahatma Gandhi Road", "route"),
  part("South Tukoganj", "sublocality_level_1", "sublocality", "political"),
  part("Indore", "locality", "political"),
  part("Madhya Pradesh", "administrative_area_level_1", "political"),
  part("India", "country", "political"),
  part("452001", "postal_code"),
];

test("address parts become our fields exactly as the checkout map always did", () => {
  assert.deepEqual(parseAddressComponents(INDORE as any, "27, MG Road, Indore"), {
    street: "27 Mahatma Gandhi Road", city: "Indore", state: "Madhya Pradesh", pincode: "452001",
    landmark: "South Tukoganj", formattedAddress: "27, MG Road, Indore",
  });
  const withPlace = parseAddressComponents([...INDORE, part("Regal Square", "point_of_interest", "establishment")] as any);
  assert.equal(withPlace.landmark, "Regal Square", "a named place beats the neighbourhood");
  assert.deepEqual(parseAddressComponents([] as any), { street: "", city: "", state: "", pincode: "", landmark: "", formattedAddress: "" });
});

test("address lookup is safe when Google Maps is not loaded", async () => {
  assert.equal(isGoogleMapsReady(), false);
  assert.equal(await reverseGeocode(22.71, 75.85), null);
});

test("address lookup uses Google when loaded, and never throws", async t => {
  const g: any = globalThis;
  const saved = { window: g.window, google: g.google };
  t.after(() => { g.window = saved.window; g.google = saved.google; });
  let status = "OK";
  g.google = { maps: { Geocoder: class { geocode(_req: any, cb: any) { cb(status === "OK" ? [{ address_components: INDORE, formatted_address: "full" }] : null, status); } } } };
  g.window = { google: g.google };
  assert.equal((await reverseGeocode(22.71, 75.85))!.pincode, "452001");
  status = "ZERO_RESULTS";
  assert.equal(await reverseGeocode(22.71, 75.85), null);
  assert.equal(await reverseGeocode(NaN, 75.85), null);
  g.google.maps.Geocoder = class { constructor() { throw new Error("quota"); } };
  g.window.google = g.google;
  assert.equal(await reverseGeocode(22.71, 75.85), null);
});

test("device location: plain-language errors for blocked, slow and unsupported", async t => {
  const g: any = globalThis;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const savedWindow = g.window;
  t.after(() => { if (saved) Object.defineProperty(globalThis, "navigator", saved); g.window = savedWindow; });
  const setGeo = (geolocation: any) => Object.defineProperty(globalThis, "navigator", { value: { geolocation }, configurable: true, writable: true });
  g.window = { isSecureContext: true };

  setGeo(undefined);
  await assert.rejects(getDevicePosition(), /not supported/);

  const fail = (code: number) => ({ getCurrentPosition: (_ok: any, err: any) => err({ code, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }) });
  setGeo(fail(1));
  await assert.rejects(getDevicePosition(), /permission was blocked/);
  setGeo(fail(3));
  await assert.rejects(getDevicePosition(), /took too long/);
  setGeo(fail(2));
  await assert.rejects(getDevicePosition(), /Could not find your location/);

  let options: any;
  setGeo({ getCurrentPosition: (ok: any, _err: any, opts: any) => { options = opts; ok({ coords: { latitude: 22.7195689, longitude: 75.8577258, accuracy: 18.4 } }); } });
  assert.deepEqual(await getDevicePosition(), { lat: 22.719569, lng: 75.857726, accuracyMeters: 18 });
  assert.equal(options.enableHighAccuracy, true);

  g.window = { isSecureContext: false };
  await assert.rejects(getDevicePosition(), /secure/);
  assert.ok(APPROXIMATE_ACCURACY_METERS >= 100);
});

test("checkout map: button moves the pin; address still fills through the same path; extra data never leaks", () => {
  const picker = fe("components/GoogleMapsLocationPicker.tsx");
  assert.match(picker, /Use my current location/);
  assert.match(picker, /showCurrentLocationButton = true/);
  assert.match(picker, /getDevicePosition\(\)/);
  assert.match(picker, /panTo\(\{ lat: position\.lat, lng: position\.lng \}\)/);
  assert.match(picker, /onLocationSelect\(lat, lng, \{\s*street: found\.street,\s*city: found\.city,\s*state: found\.state,\s*pincode: found\.pincode,\s*landmark: found\.landmark\s*\}\)/,
    "only the five address fields go to the checkout pages");
  assert.match(picker, /approximate/);
  assert.match(picker, /type="button"/, "never submits a surrounding form");
});

test("seller pickup card: fills from the store pin, never overwrites typed values on its own, still saved by the seller", () => {
  const card = fe("modules/seller/components/SellerPickupDetailsCard.tsx");
  assert.match(card, /Fill from store map pin/);
  assert.match(card, /if \(!pickupPincode && !pickupState\.trim\(\)\) void fillFromStorePin\(true\)/);
  assert.match(card, /libraries: GOOGLE_MAPS_PLACES_LIBRARIES/, "same loader options as the store map");
  assert.doesNotMatch(card, /fillFromStorePin[\s\S]{0,400}updateSellerPickupProfile/, "auto-fill does not save");
  assert.match(fe("modules/seller/pages/SellerAccountSettings.tsx"), /<SellerPickupDetailsCard storeLatitude=\{sellerData\.latitude\} storeLongitude=\{sellerData\.longitude\} \/>/);
  const loaders = fe("components/LocationPickerMap.tsx") + fe("components/GoogleMapsAutocomplete.tsx");
  assert.match(loaders, /const libraries: Libraries = \['places'\]/);
});

test("admin store settings: Detect GPS fills only empty fields; the button fills from the coordinates", () => {
  const page = fe("modules/admin/pages/AdminStoreSettings.tsx");
  assert.match(page, /void fillAddressFromCoordinates\(\s*parseFloat\(pos\.coords\.latitude\.toFixed\(6\)\),\s*parseFloat\(pos\.coords\.longitude\.toFixed\(6\)\),\s*true\s*\)/);
  assert.match(page, /onClick=\{\(\) => void fillAddressFromCoordinates\(latitude, longitude, false\)\}/);
  assert.match(page, /PLACEHOLDER_ADDRESS = "Admin Store Headquarters"/);
  assert.match(page, /PINCODE_PATTERN\.test\(found\.pincode\)/, "only a valid pincode is filled");
});
