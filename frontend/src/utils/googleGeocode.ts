import type { Libraries } from '@react-google-maps/api';

/**
 * Shared helpers for "use my location" and address auto-fill.
 *
 * Google Maps is loaded by the existing `useJsApiLoader` calls; these helpers only
 * use it once it is loaded (they never load a second copy of the script).
 */

/** Same loader libraries as GoogleMapsAutocomplete / LocationPickerMap (the loader requires identical options). */
export const GOOGLE_MAPS_PLACES_LIBRARIES: Libraries = ['places'];

export interface GeocodedAddress {
  street: string;
  city: string;
  state: string;
  pincode: string;
  landmark: string;
  /** Google's full one-line address, e.g. "27, MG Road, South Tukoganj, Indore, Madhya Pradesh 452001, India". */
  formattedAddress: string;
}

/** Turns Google address parts into our address fields (same rules the checkout map has always used). */
export function parseAddressComponents(components: google.maps.GeocoderAddressComponent[], formattedAddress = ''): GeocodedAddress {
  let street = '';
  let city = '';
  let state = '';
  let pincode = '';
  let landmark = '';
  components.forEach(component => {
    const types = component.types;
    if (types.includes('street_number')) street = component.long_name + ' ' + street;
    if (types.includes('route')) street += component.long_name;
    if (types.includes('locality')) city = component.long_name;
    if (types.includes('administrative_area_level_1')) state = component.long_name;
    if (types.includes('postal_code')) pincode = component.long_name;
    if (types.includes('point_of_interest') || types.includes('establishment') || types.includes('premise')) {
      landmark = component.long_name;
    } else if (!landmark && (types.includes('sublocality') || types.includes('sublocality_level_1'))) {
      landmark = component.long_name;
    }
  });
  return { street: street.trim(), city, state, pincode, landmark, formattedAddress };
}

export const isGoogleMapsReady = () => typeof window !== 'undefined' && !!(window as any).google?.maps?.Geocoder;

/** Address for a map point, or null when Google is not loaded or has no answer. Never throws. */
export function reverseGeocode(lat: number, lng: number): Promise<GeocodedAddress | null> {
  if (!isGoogleMapsReady() || !Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      new google.maps.Geocoder().geocode({ location: { lat, lng } }, (results, status) => {
        if (status === 'OK' && results && results[0]) {
          resolve(parseAddressComponents(results[0].address_components, results[0].formatted_address || ''));
        } else {
          resolve(null);
        }
      });
    } catch {
      resolve(null);
    }
  });
}

export interface DevicePosition { lat: number; lng: number; accuracyMeters: number }

/** The device's current position, with a plain-language error message on failure. */
export function getDevicePosition(): Promise<DevicePosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Location is not supported on this device or browser.'));
      return;
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      reject(new Error('Location only works on a secure (https) page.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => resolve({
        lat: parseFloat(position.coords.latitude.toFixed(6)),
        lng: parseFloat(position.coords.longitude.toFixed(6)),
        accuracyMeters: Math.round(position.coords.accuracy || 0),
      }),
      error => {
        const message = error.code === error.PERMISSION_DENIED
          ? 'Location permission was blocked. Allow location for this site in your browser settings, or move the pin yourself.'
          : error.code === error.TIMEOUT
            ? 'Finding your location took too long. Please try again or move the pin yourself.'
            : 'Could not find your location. Please try again or move the pin yourself.';
        reject(new Error(message));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** Above this, the position is a rough guess (common on laptops), so we ask the user to check the pin. */
export const APPROXIMATE_ACCURACY_METERS = 200;
