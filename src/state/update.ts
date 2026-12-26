import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { UPDATE_URLS } from '../config';
import { fetchLatest, isNewer, type LatestBuild } from '../lib/update';

const SNOOZE_KEY = 'axon.update.snooze.v1';
/** After "Later" the same build is not offered again for this long. */
export const SNOOZE_MS = 12 * 60 * 60 * 1000;
/** Looking again when the app comes back to the front is skipped if the last look was this recent. */
const MIN_GAP_MS = 3 * 60 * 60 * 1000;

interface UpdateState {
  available: LatestBuild | null;
  lastChecked: number;
  /** look for a newer build; resolves to the build that should be offered, if any */
  check: (opts?: { force?: boolean; installed?: number; urls?: string[]; fetchFn?: Parameters<typeof fetchLatest>[1] }) => Promise<LatestBuild | null>;
  later: () => Promise<void>;
}

/** The build number of the app on this phone (the Android versionCode), or 0 when unknown. */
export function installedBuild(): number {
  const n = Number(Application.nativeBuildVersion);
  return Number.isFinite(n) ? n : 0;
}

export const useUpdate = create<UpdateState>((set, get) => ({
  available: null,
  lastChecked: 0,

  check: async (opts = {}) => {
    // Only Android installs an APK by hand. Other places never show the notice.
    if (Platform.OS !== 'android' && opts.installed === undefined) return null;
    if (!opts.force && Date.now() - get().lastChecked < MIN_GAP_MS) return get().available;
    set({ lastChecked: Date.now() });
    const latest = await fetchLatest(opts.urls ?? UPDATE_URLS, opts.fetchFn);
    if (!latest || !isNewer(latest, opts.installed ?? installedBuild())) {
      set({ available: null });
      return null;
    }
    try {
      const raw = await AsyncStorage.getItem(SNOOZE_KEY);
      const snooze = raw ? (JSON.parse(raw) as { code: number; until: number }) : null;
      if (!opts.force && snooze && snooze.code === latest.versionCode && snooze.until > Date.now()) {
        set({ available: null });
        return null;
      }
    } catch {
      // no saved choice
    }
    set({ available: latest });
    return latest;
  },

  later: async () => {
    const a = get().available;
    set({ available: null });
    if (!a) return;
    try {
      await AsyncStorage.setItem(SNOOZE_KEY, JSON.stringify({ code: a.versionCode, until: Date.now() + SNOOZE_MS }));
    } catch {
      // it will simply be offered again next time
    }
  },
}));
