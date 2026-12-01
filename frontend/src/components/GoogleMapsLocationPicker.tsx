import { useCallback, useRef, useEffect, useState } from 'react';
import { GoogleMap, useJsApiLoader } from '@react-google-maps/api';
import { APPROXIMATE_ACCURACY_METERS, getDevicePosition, reverseGeocode } from '../utils/googleGeocode';

interface GoogleMapsLocationPickerProps {
    initialLat: number;
    initialLng: number;
    onLocationSelect: (lat: number, lng: number, address?: { street?: string, city?: string, state?: string, pincode?: string, landmark?: string }) => void;
    height?: string;
    /** Shows a "Use my current location" button on the map (default on). */
    showCurrentLocationButton?: boolean;
}

const mapContainerStyle = {
    width: '100%',
    height: '100%'
};

export default function GoogleMapsLocationPicker({
    initialLat,
    initialLng,
    onLocationSelect,
    height = '200px',
    showCurrentLocationButton = true
}: GoogleMapsLocationPickerProps) {
    const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
    const mapRef = useRef<google.maps.Map | null>(null);
    const [center, setCenter] = useState({ lat: initialLat, lng: initialLng });
    const isDragging = useRef(false);
    const [locating, setLocating] = useState(false);
    const [locateMessage, setLocateMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

    const { isLoaded, loadError } = useJsApiLoader({
        id: 'google-map-script',
        googleMapsApiKey: apiKey || ''
    });

    // Update center when initial props change significantly
    useEffect(() => {
        if (initialLat && initialLng) {
            const latDiff = Math.abs(center.lat - initialLat);
            const lngDiff = Math.abs(center.lng - initialLng);
            // Only update if change is significant (> 100m)
            if (latDiff > 0.001 || lngDiff > 0.001) {
                setCenter({ lat: initialLat, lng: initialLng });
                if (mapRef.current) {
                    mapRef.current.panTo({ lat: initialLat, lng: initialLng });
                }
            }
        }
    }, [initialLat, initialLng]);

    const onLoad = useCallback((map: google.maps.Map) => {
        mapRef.current = map;
    }, []);

    const onUnmount = useCallback(() => {
        mapRef.current = null;
    }, []);

    const handleDragStart = useCallback(() => {
        isDragging.current = true;
        setLocateMessage(null);
    }, []);

    const handleDragEnd = useCallback(() => {
        isDragging.current = false;
        // Logic moved to handleIdle to prevent race conditions and double updates
    }, []);

    /** Saves the point and fills the address from it (Google reverse geocoding). */
    const reportLocation = useCallback((lat: number, lng: number) => {
        setCenter({ lat, lng });
        void reverseGeocode(lat, lng).then(found => {
            if (found) {
                onLocationSelect(lat, lng, {
                    street: found.street,
                    city: found.city,
                    state: found.state,
                    pincode: found.pincode,
                    landmark: found.landmark
                });
            } else {
                onLocationSelect(lat, lng);
            }
        });
    }, [onLocationSelect]);

    const handleIdle = useCallback(() => {
        // Capture location when map becomes idle (after drag or animation)
        if (!isDragging.current && mapRef.current) {
            const newCenter = mapRef.current.getCenter();
            if (newCenter) {
                const lat = parseFloat(newCenter.lat().toFixed(6));
                const lng = parseFloat(newCenter.lng().toFixed(6));

                // Only update if there's a real change (or if we need to fetch address)
                if (Math.abs(lat - center.lat) > 0.00001 || Math.abs(lng - center.lng) > 0.00001) {
                    setCenter({ lat, lng });

                    reportLocation(lat, lng);
                }
            }
        }
    }, [center.lat, center.lng, reportLocation]);

    /** Moves the pin to the device's GPS position; the address fields then fill in the usual way. */
    const goToCurrentLocation = useCallback(async () => {
        if (locating) return;
        setLocating(true);
        setLocateMessage(null);
        try {
            const position = await getDevicePosition();
            const samePlace = Math.abs(position.lat - center.lat) <= 0.00001 && Math.abs(position.lng - center.lng) <= 0.00001;
            if (mapRef.current) {
                mapRef.current.panTo({ lat: position.lat, lng: position.lng });
                mapRef.current.setZoom(18);
            }
            // When the map does not move, the idle event will not fire, so fill the address directly.
            if (samePlace || !mapRef.current) reportLocation(position.lat, position.lng);
            if (position.accuracyMeters > APPROXIMATE_ACCURACY_METERS) {
                const distance = position.accuracyMeters >= 1000 ? `${(position.accuracyMeters / 1000).toFixed(1)} km` : `${position.accuracyMeters} m`;
                setLocateMessage({ tone: 'info', text: `Location is approximate (within about ${distance}). Please move the pin to your exact doorstep.` });
            }
        } catch (error: any) {
            setLocateMessage({ tone: 'error', text: error?.message || 'Could not find your location.' });
        } finally {
            setLocating(false);
        }
    }, [locating, center.lat, center.lng, reportLocation]);

    if (loadError) {
        return (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-center" style={{ height }}>
                <p className="text-red-800 text-sm">❌ Failed to load Google Maps</p>
            </div>
        );
    }

    if (!isLoaded) {
        return (
            <div className="bg-gray-100 rounded-lg p-4 text-center flex items-center justify-center" style={{ height }}>
                <div className="flex flex-col items-center">
                    <div className="animate-spin text-2xl mb-2">🗺️</div>
                    <p className="text-gray-600 text-sm">Loading map...</p>
                </div>
            </div>
        );
    }

    if (!apiKey) {
        return (
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-center" style={{ height }}>
                <p className="text-yellow-800 text-sm">⚠️ Google Maps API key not configured</p>
            </div>
        );
    }

    return (
        <div className="relative rounded-lg overflow-hidden border border-neutral-300 shadow-sm" style={{ height }}>
            <GoogleMap
                mapContainerStyle={mapContainerStyle}
                center={center}
                zoom={17}
                onLoad={onLoad}
                onUnmount={onUnmount}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onIdle={handleIdle}
                options={{
                    zoomControl: true,
                    streetViewControl: false,
                    mapTypeControl: false,
                    fullscreenControl: false,
                    gestureHandling: 'greedy',
                    styles: [
                        {
                            featureType: 'poi',
                            elementType: 'labels',
                            stylers: [{ visibility: 'off' }]
                        }
                    ]
                }}
            />

            {/* Fixed Center Pin Overlay */}
            <div
                className="absolute top-1/2 left-1/2 z-10 pointer-events-none"
                style={{ transform: 'translate(-50%, -100%)' }}
            >
                <div className="flex flex-col items-center">
                    {/* Pin icon */}
                    <svg
                        width="40"
                        height="40"
                        viewBox="0 0 24 24"
                        fill="none"
                        className="drop-shadow-lg"
                    >
                        <path
                            d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"
                            fill="#EF4444"
                            stroke="#B91C1C"
                            strokeWidth="1"
                        />
                        <circle cx="12" cy="9" r="2.5" fill="white" />
                    </svg>
                    {/* Shadow dot */}
                    <div
                        className="w-3 h-1 bg-black/20 rounded-full mt-1"
                        style={{ filter: 'blur(1px)' }}
                    />
                </div>
            </div>

            {showCurrentLocationButton && (
                <div className="absolute top-2 left-2 right-14 z-10 flex flex-col items-start gap-1.5">
                    <button
                        type="button"
                        onClick={() => void goToCurrentLocation()}
                        disabled={locating}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#FF2E7A] shadow-md border border-slate-200 hover:bg-slate-50 active:scale-95 transition-all disabled:opacity-70"
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="3.5" />
                            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                            <circle cx="12" cy="12" r="7.5" />
                        </svg>
                        {locating ? 'Finding your location…' : 'Use my current location'}
                    </button>
                    {locateMessage && (
                        <p
                            role={locateMessage.tone === 'error' ? 'alert' : 'status'}
                            className={`max-w-xs rounded-lg px-2.5 py-1.5 text-[11px] font-medium shadow-sm ${locateMessage.tone === 'error' ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}
                        >
                            {locateMessage.text}
                        </p>
                    )}
                </div>
            )}

            {/* Instruction overlay */}
            <div className="absolute bottom-2 left-2 right-2 z-10">
                <div className="bg-white/90 backdrop-blur-sm rounded-lg px-3 py-2 text-center shadow-sm">
                    <p className="text-xs text-neutral-700 font-medium">
                        📍 Move the map to set your exact delivery location
                    </p>
                </div>
            </div>
        </div>
    );
}
