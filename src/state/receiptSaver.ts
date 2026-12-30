import { useEffect } from 'react';
import { AppState } from 'react-native';
import { listMyOrders } from '../api/customer';
import { autoSaveReceipt, loadReceipt } from '../lib/receipt';
import { useBiz } from './biz';
import { useSession } from './session';

/** How often a customer's recent orders are checked for a receipt to save, in milliseconds. */
export const saverTiming = { ms: 30000 };
const RECENT = 3 * 86400000;

/**
 * Saves receipts for the customer without them having to open anything: when an order is placed
 * (payment pending) and again when the shop confirms the money (paid), wherever they are in the app.
 */
export function useReceiptSaver(userId: string | undefined) {
  const version = useBiz((s) => s.version);
  useEffect(() => {
    if (!userId || useSession.getState().profile?.walkin) return;
    let on = true;
    const run = async () => {
      try {
        const since = Date.now() - RECENT;
        for (const o of await listMyOrders(userId)) {
          if (!on) return;
          if (o.status === 'cancelled' || Date.parse(o.payment_approved_at ?? o.created_at) < since) continue;
          const state = `${o.id}:${o.payment_status}`;
          if (handled.has(state)) continue;
          if ((await autoSaveReceipt(await loadReceipt({ orderId: o.id }))).app) handled.add(state);
        }
      } catch {
        // no connection, or the database is not upgraded yet: the next round tries again
      }
    };
    void run();
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background') void run();
    }, saverTiming.ms);
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') void run();
    });
    return () => {
      on = false;
      clearInterval(timer);
      app.remove();
    };
  }, [userId, version]);
}

const handled = new Set<string>();
/** For tests: forget what was already saved in this run of the app. */
export const resetSaver = () => handled.clear();
