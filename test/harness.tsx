import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import App from '../App';
import { useBiz } from '../src/state/biz';
import { useChatBadge } from '../src/state/chat';
import { useReviews } from '../src/state/reviews';
import { useStanding } from '../src/state/standing';
import { useCart } from '../src/state/cart';
import { useNet } from '../src/state/net';
import { useOutbox } from '../src/state/outbox';
import { usePrefs } from '../src/state/prefs';
import { resetSaver } from '../src/state/receiptSaver';
import { useSession } from '../src/state/session';
import { useVisit } from '../src/state/visit';
import { useWishlist } from '../src/state/wishlist';
import { setThemeMode } from '../src/theme';
import { backend, resetBackend } from './fakeBackend';
import { resetNet } from './mockNet';
import { resetPhone } from './mockPush';
import { resetFiles } from './mockPhone';
import { resetReceipts } from './mockReceipts';

/** Waiting for the real 1.6 second splash, then data, needs more than the 1 second default. */
export const SLOW = { timeout: 8000 };

export async function resetAll() {
  resetBackend();
  resetNet();
  resetPhone();
  resetFiles();
  resetReceipts();
  await AsyncStorage.clear();
  setThemeMode('dark');
  useNet.setState(useNet.getInitialState(), true);
  useOutbox.setState(useOutbox.getInitialState(), true);
  useSession.setState(useSession.getInitialState(), true);
  usePrefs.setState(usePrefs.getInitialState(), true);
  useCart.setState(useCart.getInitialState(), true);
  useWishlist.setState(useWishlist.getInitialState(), true);
  useBiz.setState(useBiz.getInitialState(), true);
  useChatBadge.setState(useChatBadge.getInitialState(), true);
  useStanding.setState(useStanding.getInitialState(), true);
  useReviews.setState(useReviews.getInitialState(), true);
  useVisit.setState(useVisit.getInitialState(), true);
  resetSaver();
}

export async function giveConsent() {
  await AsyncStorage.setItem('axon.consent.v1', JSON.stringify({ at: new Date().toISOString(), contact: false }));
}

/** Pretend this person is already logged in when the app opens. */
export function loginAs(profileId: string) {
  const acc = backend.accounts.find((a) => a.id === profileId);
  if (!acc) throw new Error(`no such account ${profileId}`);
  backend.session = { user: { id: acc.id, email: acc.email } };
}

export async function openApp() {
  await render(<App />);
}

export async function pause(ms: number) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

export { act, screen, waitFor };
