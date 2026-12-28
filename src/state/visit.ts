import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import type { RootParams } from '../nav/types';

/**
 * The order a person in the shop is still waiting to pay for. It is kept on the phone, so closing
 * the app (to open M-Pesa, say) or a restart brings them back to the waiting screen instead of
 * losing the wait. Customers shopping online never have one, so they are never logged out.
 */
export type VisitOrder = RootParams['OrderDone'] & { orderId: string };

const KEY = 'axon.walkin.visit.v1';

interface VisitState {
  order: VisitOrder | null;
  /** True once the shop has the money and the receipt is saved, or the order was cancelled. */
  settled: boolean;
  start: (userId: string, order: VisitOrder) => Promise<void>;
  load: (userId: string) => Promise<void>;
  settle: () => void;
  clear: () => void;
}

export const useVisit = create<VisitState>((set) => ({
  order: null,
  settled: false,
  start: async (userId, order) => {
    set({ order, settled: false });
    await AsyncStorage.setItem(KEY, JSON.stringify({ userId, order })).catch(() => undefined);
  },
  load: async (userId) => {
    const raw = await AsyncStorage.getItem(KEY).catch(() => null);
    const saved = raw ? (JSON.parse(raw) as { userId: string; order: VisitOrder }) : null;
    set({ order: saved && saved.userId === userId ? saved.order : null, settled: false });
  },
  settle: () => set({ settled: true }),
  clear: () => {
    set({ order: null, settled: false });
    void AsyncStorage.removeItem(KEY).catch(() => undefined);
  },
}));

/** True while the shop still has to confirm the payment: nothing may log this person out by itself. */
export const waitingForShop = (): boolean => {
  const { order, settled } = useVisit.getState();
  return !!order && !settled;
};
