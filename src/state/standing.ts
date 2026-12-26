import { create } from 'zustand';
import { myStanding } from '../api/moderation';
import type { MySanction, Standing } from '../types';

/**
 * How the signed-in account stands: fine, restricted, suspended or banned. A suspended or banned person
 * sees only the account notice; a restricted one sees the app but cannot change anything.
 */
interface StandingState {
  standing: Standing;
  sanctions: MySanction[];
  refresh: () => Promise<void>;
  clear: () => void;
}

let inflight: Promise<void> | null = null;

export const useStanding = create<StandingState>((set) => ({
  standing: 'good',
  sanctions: [],
  refresh: () => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const s = await myStanding();
        set({ standing: s.standing, sanctions: s.sanctions });
      } catch {
        // no connection, or the database is not upgraded yet: keep what is showing
      }
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  },
  clear: () => set({ standing: 'good', sanctions: [] }),
}));

/** True when the person can look around but not change anything. */
export const isRestricted = (s: Standing) => s === 'restricted';
/** True when the account is closed: the app shows the notice and nothing else. */
export const isClosed = (s: Standing) => s === 'suspended' || s === 'banned';

/** The action that decides the standing: the strongest one that is running. */
export function mainSanction(list: MySanction[]): MySanction | null {
  const rank = { ban: 3, suspend: 2, restrict: 1 } as const;
  return [...list].sort((a, b) => rank[b.kind] - rank[a.kind])[0] ?? null;
}
