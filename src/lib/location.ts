import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { AppError } from './errors';

/** A position on Earth, with a readable place name when the phone could work one out. */
export interface Fix {
  lat: number;
  lng: number;
  /** how many metres the phone says it could be off by */
  accuracy: number | null;
  label: string;
}

export type LocationAccess = 'granted' | 'ask' | 'blocked';

/** Where the permission stands, without showing the phone's question. */
export async function locationAccess(): Promise<LocationAccess> {
  try {
    const p = await Location.getForegroundPermissionsAsync();
    if (p.granted) return 'granted';
    return p.canAskAgain ? 'ask' : 'blocked';
  } catch {
    return 'ask';
  }
}

export function openLocationSettings(): void {
  void Linking.openSettings().catch(() => undefined);
}

/** A short place name such as "Westlands, Nairobi", or an empty string if none is known. */
export async function placeLabel(lat: number, lng: number): Promise<string> {
  try {
    const found = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    const a = found[0];
    if (!a) return '';
    const area = a.district || a.subregion || a.street || a.name || '';
    const city = a.city || a.region || '';
    return [area, city].filter((x, i, all) => x && all.indexOf(x) === i).join(', ');
  } catch {
    return '';
  }
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(null);
      },
    );
  });

/**
 * Asks the phone for permission (the usual "Allow while using the app" question) and returns where the
 * phone is now. Throws an AppError with a sentence the person can act on when that is not possible.
 */
export async function requestLocation(): Promise<Fix> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) {
    throw new AppError(
      perm.canAskAgain
        ? 'Location is off for AXON. Allow it when your phone asks, and AXON can find what is near you.'
        : 'Location is blocked for AXON. Open your phone settings, allow Location for AXON, then come back.',
    );
  }
  if (!(await Location.hasServicesEnabledAsync().catch(() => true))) {
    throw new AppError('Your phone location (GPS) is switched off. Turn it on from the quick settings and try again.');
  }
  let pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 20000);
  if (!pos) pos = await Location.getLastKnownPositionAsync().catch(() => null);
  if (!pos) throw new AppError('Could not get your position. Move near a window or outside, then try again.');
  const lat = pos.coords.latitude;
  const lng = pos.coords.longitude;
  return { lat, lng, accuracy: pos.coords.accuracy ?? null, label: await placeLabel(lat, lng) };
}
