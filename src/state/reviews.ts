import { create } from 'zustand';
import { myReviews, reviewableOrders } from '../api/reviews';
import type { MyReview, ReviewableOrder } from '../types';

/**
 * What the customer has rated, and the finished orders they have not rated yet. The "How was it?"
 * sheet is drawn from the first of these.
 */
interface ReviewState {
  pending: ReviewableOrder[];
  mine: Record<string, MyReview>;
  check: () => Promise<void>;
  loadMine: () => Promise<void>;
  /** the sheet for this order is answered or put off */
  settle: (orderId: string, review?: MyReview) => void;
  clear: () => void;
}

export const useReviews = create<ReviewState>((set, get) => ({
  pending: [],
  mine: {},
  check: async () => {
    try {
      const pending = await reviewableOrders();
      set({ pending });
    } catch {
      // offline, or the database is not upgraded yet: no prompt
    }
  },
  loadMine: async () => {
    try {
      const rows = await myReviews();
      set({ mine: Object.fromEntries(rows.map((r) => [r.order_id, r])) });
    } catch {
      // keep what is showing
    }
  },
  settle: (orderId, review) =>
    set({
      pending: get().pending.filter((p) => p.order_id !== orderId),
      mine: review ? { ...get().mine, [orderId]: review } : get().mine,
    }),
  clear: () => set({ pending: [], mine: {} }),
}));
