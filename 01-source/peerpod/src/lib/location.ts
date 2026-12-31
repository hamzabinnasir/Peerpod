import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { DEMO, post } from '../api/client';

export interface ChildLocationPoint {
  id: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  label: string | null;
  recorded_at: string;
}

export async function sendChildLocationCheckIn(promptPermission = false): Promise<ChildLocationPoint | null> {
  if (DEMO) return null;
  try {
    const existing = await Location.getForegroundPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted' && promptPermission) {
      const asked = await Location.requestForegroundPermissionsAsync();
      status = asked.status;
    }
    if (status !== 'granted') return null;

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const { latitude, longitude, accuracy } = pos.coords;

    let label: string | null = null;
    if (Platform.OS !== 'web') {
      try {
        const places = await Location.reverseGeocodeAsync({ latitude, longitude });
        const p = places[0];
        if (p) {
          label = [p.name || p.street, p.city || p.district || p.subregion, p.region].filter(Boolean).join(', ').slice(0, 160) || null;
        }
      } catch {
        // Geocoding is optional and may fail offline.
      }
    }

    return await post<ChildLocationPoint>('/child/location', {
      lat: latitude,
      lng: longitude,
      accuracyM: typeof accuracy === 'number' ? Math.round(accuracy) : null,
      label,
    });
  } catch {
    return null;
  }
}

export function buildMapUrl(lat: number, lng: number, label?: string | null): string {
  const q = encodeURIComponent(label || 'Child check-in');
  if (Platform.OS === 'ios') return `https://maps.apple.com/?ll=${lat},${lng}&q=${q}`;
  if (Platform.OS === 'android') return `geo:${lat},${lng}?q=${lat},${lng}(${q})`;
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
}
