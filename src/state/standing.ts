import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { myStanding } from '../api/moderation';
import type { MySanction, Standing } from '../types';

/**
 * How the signed-in account stands: fine, restricted, suspended or banned. Anything but fine locks the
 * account: the person sees only the notice, where they can download their data and ask for a review.
 */
interface StandingState {
  standing: Standing;
  sanctions: MySanction[];
  /** Asks the server. With the account's id the answer is kept on the phone for when there is no connection. */
  refresh: (userId?: string) => Promise<void>;
  restore: (userId: string) => Promise<void>;
  clear: () => void;
}

const key = (userId: string) => `axon.standing.v1.${userId}`;

let inflight: Promise<void> | null = null;

export const useStanding = create<StandingState>((set) => ({
  standing: 'good',
  sanctions: [],
  refresh: (userId) => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const s = await myStanding();
        set({ standing: s.standing, sanctions: s.sanctions });
        if (userId) await AsyncStorage.setItem(key(userId), JSON.stringify(s.sanctions)).catch(() => undefined);
      } catch {
        // no connection, or the database is not upgraded yet: keep what is showing
      }
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  },
  restore: async (userId) => {
    const raw = await AsyncStorage.getItem(key(userId)).catch(() => null);
    const list = (raw ? (JSON.parse(raw) as MySanction[]) : []).filter((x) => !x.ends_at || Date.parse(x.ends_at) > Date.now());
    const kind = mainSanction(list)?.kind;
    set({ standing: kind === 'ban' ? 'banned' : kind === 'suspend' ? 'suspended' : kind === 'restrict' ? 'restricted' : 'good', sanctions: list });
  },
  clear: () => set({ standing: 'good', sanctions: [] }),
}));

/** True when the account is locked: the app shows the notice and nothing else. */
export const isClosed = (s: Standing) => s !== 'good';

/** The action that decides the standing: the strongest one that is running. */
export function mainSanction(list: MySanction[]): MySanction | null {
  const rank = { ban: 3, suspend: 2, restrict: 1 } as const;
  return [...list].sort((a, b) => rank[b.kind] - rank[a.kind])[0] ?? null;
}
