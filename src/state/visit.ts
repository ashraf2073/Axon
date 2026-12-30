import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import type { RootParams } from '../nav/types';

/**
 * One visit inside a shop: the email the receipt goes to, and the order still waiting to be paid. Both
 * are kept on the phone only while the visit lasts, so closing the app (to open M-Pesa, say) or a
 * restart brings the person back to the waiting screen. Logging out erases them.
 */
export type VisitOrder = RootParams['OrderDone'] & { orderId: string };

const KEY = 'axon.walkin.visit.v1';

interface VisitState {
  email: string;
  order: VisitOrder | null;
  /** True once the shop has the money and the receipt is on its way, or the order was cancelled. */
  settled: boolean;
  open: (userId: string, email: string) => Promise<void>;
  start: (userId: string, order: VisitOrder) => Promise<void>;
  load: (userId: string) => Promise<void>;
  settle: () => void;
  clear: () => void;
}

export const useVisit = create<VisitState>((set, get) => ({
  email: '',
  order: null,
  settled: false,
  open: async (userId, email) => {
    set({ email, order: null, settled: false });
    await AsyncStorage.setItem(KEY, JSON.stringify({ userId, email })).catch(() => undefined);
  },
  start: async (userId, order) => {
    set({ order, settled: false });
    await AsyncStorage.setItem(KEY, JSON.stringify({ userId, email: get().email, order })).catch(() => undefined);
  },
  load: async (userId) => {
    const raw = await AsyncStorage.getItem(KEY).catch(() => null);
    const saved = raw ? (JSON.parse(raw) as { userId: string; email?: string; order?: VisitOrder }) : null;
    const mine = saved && saved.userId === userId ? saved : null;
    set({ order: mine?.order ?? null, email: mine?.email ?? '', settled: false });
  },
  settle: () => set({ settled: true }),
  clear: () => {
    set({ email: '', order: null, settled: false });
    void AsyncStorage.removeItem(KEY).catch(() => undefined);
  },
}));

/** True while the shop still has to confirm the payment: nothing may log this person out by itself. */
export const waitingForShop = (): boolean => {
  const { order, settled } = useVisit.getState();
  return !!order && !settled;
};
