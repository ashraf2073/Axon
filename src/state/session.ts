import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { create } from 'zustand';
import { claimRole, confirmSignupCode, enterShop as enterShopApi, passwordLogin } from '../api/account';
import { signInWithProvider, type SocialProvider } from '../api/oauth';
import { listMyStores } from '../api/owner';
import { clearCache } from '../lib/cache';
import { disablePush } from '../lib/push';
import { AppError, friendly, isNetworkError } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { Profile, Role, Store } from '../types';
import { useCart } from './cart';
import { useChatBadge } from './chat';
import { useStanding } from './standing';
import { useVisit } from './visit';
import { useNet } from './net';
import { useWishlist } from './wishlist';

const activeKey = (uid: string) => `axon.activeStore.${uid}`;
const SNAPSHOT_KEY = 'axon.account.v1';
const WALKIN_KEY = 'axon.walkin.last.v1';

/** The name and number last used to enter a shop on this phone, so the next visit starts filled in. */
export async function lastWalkin(): Promise<{ name: string; phone: string } | null> {
  try {
    const raw = await AsyncStorage.getItem(WALKIN_KEY);
    const v = raw ? (JSON.parse(raw) as { name?: string; phone?: string }) : null;
    return v && typeof v.name === 'string' && typeof v.phone === 'string' ? { name: v.name, phone: v.phone } : null;
  } catch {
    return null;
  }
}

/** A copy of who is logged in and their businesses, so the app can open without a connection. */
interface Snapshot {
  uid: string;
  profile: Profile;
  stores: Store[];
  activeStoreId: string | null;
}

async function readSnapshot(): Promise<Snapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw) as Snapshot;
    return snap && snap.uid && snap.profile && Array.isArray(snap.stores) ? snap : null;
  } catch {
    return null;
  }
}

function writeSnapshot(s: Snapshot): void {
  void AsyncStorage.setItem(SNAPSHOT_KEY, JSON.stringify(s)).catch(() => undefined);
}

interface SessionState {
  /** the saved login has been looked up */
  ready: boolean;
  session: Session | null;
  accountLoaded: boolean;
  accountError: string | null;
  profile: Profile | null;
  stores: Store[];
  activeStoreId: string | null;
  pendingRole: Role | null;
  /** the shop a customer said they are standing in; the app opens it once, then forgets it */
  entryStoreId: string | null;
  /** true while a forgotten password is being reset, so the app does not open the account halfway */
  recovering: boolean;
  /** true when the account on screen is the saved copy because there is no connection */
  fromCache: boolean;

  init: () => () => void;
  loadAccount: (opts?: { force?: boolean }) => Promise<void>;
  signIn: (role: Role, email: string, password: string) => Promise<void>;
  /** Sign in (or sign up) with TriBridge. Returns false when the person closed the page. */
  signInWithProvider: (role: Role, provider: SocialProvider) => Promise<boolean>;
  /** A customer in a shop: a name, a phone number and a password. Opens that shop's page afterwards. */
  enterShop: (input: {
    storeId: string;
    name: string;
    phone: string;
    password: string;
    newPassword?: string;
  }) => Promise<{ isNew: boolean; name: string; code: string; mustChange?: boolean }>;
  clearEntryStore: () => void;
  /** Confirms a new account with the code from its email, which also logs the person in. */
  confirmSignup: (role: Role, email: string, code: string) => Promise<void>;
  /** 'local' ends the login on this phone only; 'global' (the default) ends it on every device. */
  signOut: (scope?: 'global' | 'local') => Promise<void>;
  reset: () => void;
  setActiveStore: (id: string) => void;
  upsertStore: (s: Store) => void;
  removeStore: (id: string) => void;
  patchProfile: (p: Partial<Profile>) => void;
  setRecovering: (on: boolean) => void;
}

/** Thrown after a person logs in on the wrong side (an owner email on the customer door, or the reverse). */
class RoleMismatch extends AppError {}

let inflight: Promise<void> | null = null;

export const useSession = create<SessionState>((set, get) => {
  const keepSnapshot = () => {
    const { profile, stores, activeStoreId } = get();
    if (profile && !get().fromCache) writeSnapshot({ uid: profile.id, profile, stores, activeStoreId });
  };

  return {
    ready: false,
    session: null,
    accountLoaded: false,
    accountError: null,
    profile: null,
    stores: [],
    activeStoreId: null,
    pendingRole: null,
    entryStoreId: null,
    recovering: false,
    fromCache: false,

    init: () => {
      supabase.auth
        .getSession()
        .then(async ({ data, error }) => {
          if (data.session) {
            set({ session: data.session, ready: true });
            void get().loadAccount().catch(() => undefined);
            return;
          }
          // No login could be confirmed. Without a connection the saved login is still on the phone,
          // so open the saved copy of the account instead of sending the person to the login screen.
          if (error && isNetworkError(error)) {
            const snap = await readSnapshot();
            if (snap) {
              useNet.getState().reportFailure();
              set({
                session: null,
                ready: true,
                profile: snap.profile,
                stores: snap.stores,
                activeStoreId: snap.activeStoreId,
                accountLoaded: true,
                accountError: null,
                fromCache: true,
              });
              return;
            }
          }
          set({ session: null, ready: true });
        })
        .catch(() => set({ ready: true }));

      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        set({ session });
        if (event === 'SIGNED_OUT') {
          get().reset();
          return;
        }
        if (get().recovering) return;
        const cached = get().fromCache;
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || (event === 'TOKEN_REFRESHED' && cached)) {
          // do not call Supabase from inside this callback; let it finish first
          setTimeout(() => {
            if (get().session) void get().loadAccount({ force: cached }).catch(() => undefined);
          }, 0);
        }
      });
      return () => data.subscription.unsubscribe();
    },

    loadAccount: (opts = {}) => {
      if (inflight) return inflight;
      const run = async () => {
        const sess = (await supabase.auth.getSession()).data.session;
        if (!sess) return;
        const uid = sess.user.id;
        const cur = get();
        if (!opts.force && cur.accountLoaded && cur.profile?.id === uid && !cur.fromCache) return;

        set({ accountError: null });
        try {
          const res = await supabase.from('axon_profiles').select('*').eq('id', uid).maybeSingle();
          if (res.error) throw res.error;
          let profile = res.data as Profile | null;
          if (!profile) {
            set({ profile: null, accountLoaded: true, fromCache: false });
            return;
          }
          const expect = get().pendingRole;
          // Someone who just arrived through TriBridge has no role yet. The server lets a
          // brand-new account pick its side once; for every other account this says no.
          if (expect && profile.role !== expect && (await claimRole(expect).catch(() => false))) {
            profile = { ...profile, role: expect };
          }
          if (expect && profile.role !== expect) {
            await supabase.auth.signOut();
            throw new RoleMismatch(
              profile.role === 'owner'
                ? 'This email belongs to a store owner account. Go back and choose "I run a business".'
                : 'This email belongs to a customer account. Go back and choose "I am a customer".',
            );
          }
          // how the account stands is known before the first screen, so a closed account never flashes the app
          const [stores, saved] = await Promise.all([
            profile.role === 'owner' ? listMyStores(uid) : Promise.resolve([] as Store[]),
            AsyncStorage.getItem(activeKey(uid)).catch(() => null),
            useStanding.getState().refresh(uid),
            useVisit.getState().load(uid),
          ]);
          const active = stores.find((s) => s.id === saved)?.id ?? stores[0]?.id ?? null;
          useNet.getState().reportSuccess();
          set({
            profile,
            stores,
            activeStoreId: active,
            accountLoaded: true,
            accountError: null,
            fromCache: false,
          });
          keepSnapshot();
          if (profile.role === 'customer') void useWishlist.getState().load();
        } catch (e) {
          if (e instanceof RoleMismatch) throw e;
          if (isNetworkError(e)) {
            useNet.getState().reportFailure();
            const snap = await readSnapshot();
            if (snap && snap.uid === uid) {
              // a locked account stays locked, and a payment still owed is still owed, without a connection
              await useStanding.getState().restore(uid);
              await useVisit.getState().load(uid);
              set({
                profile: snap.profile,
                stores: snap.stores,
                activeStoreId: snap.activeStoreId,
                accountLoaded: true,
                accountError: null,
                fromCache: true,
              });
              return;
            }
          }
          set({ accountError: friendly(e) });
          throw e;
        }
      };
      inflight = run().finally(() => {
        inflight = null;
      });
      return inflight;
    },

    signIn: async (role, email, password) => {
      set({ pendingRole: role });
      try {
        await passwordLogin(email, password);
        await get().loadAccount({ force: true });
      } finally {
        set({ pendingRole: null });
      }
    },

    signInWithProvider: async (role, provider) => {
      set({ pendingRole: role });
      try {
        const finished = await signInWithProvider(provider);
        if (!finished) return false;
        await get().loadAccount({ force: true });
        return true;
      } finally {
        set({ pendingRole: null });
      }
    },

    enterShop: async ({ storeId, name, phone, password, newPassword }) => {
      set({ pendingRole: 'customer' });
      try {
        const out = await enterShopApi({ name, phone, password, newPassword });
        // a temporary password: nothing opens until the customer has chosen their own
        if (out.mustChange) return out;
        void AsyncStorage.setItem(WALKIN_KEY, JSON.stringify({ name: name.trim(), phone: phone.trim() })).catch(() => undefined);
        set({ entryStoreId: storeId });
        await get().loadAccount({ force: true });
        return out;
      } finally {
        set({ pendingRole: null });
      }
    },

    clearEntryStore: () => set({ entryStoreId: null }),

    confirmSignup: async (role, email, code) => {
      set({ pendingRole: role });
      try {
        await confirmSignupCode(email, code);
        await get().loadAccount({ force: true });
      } finally {
        set({ pendingRole: null });
      }
    },

    signOut: async (scope = 'global') => {
      try {
        // this phone stops being told about the account that is leaving (while the login still works)
        await disablePush();
        await supabase.auth.signOut({ scope });
      } finally {
        get().reset();
      }
    },

    reset: () => {
      const uid = get().profile?.id;
      useCart.getState().clear();
      useWishlist.getState().clear();
      useChatBadge.getState().clear();
      useStanding.getState().clear();
      useVisit.getState().clear();
      void AsyncStorage.removeItem(SNAPSHOT_KEY).catch(() => undefined);
      if (uid) void clearCache(uid);
      set({
        session: null,
        accountLoaded: false,
        accountError: null,
        profile: null,
        stores: [],
        activeStoreId: null,
        entryStoreId: null,
        fromCache: false,
      });
    },

    setActiveStore: (id) => {
      set({ activeStoreId: id });
      const uid = get().profile?.id;
      if (uid) void AsyncStorage.setItem(activeKey(uid), id).catch(() => undefined);
      keepSnapshot();
    },

    upsertStore: (s) => {
      const list = get().stores;
      const exists = list.some((x) => x.id === s.id);
      set({ stores: exists ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s] });
      keepSnapshot();
    },

    removeStore: (id) => {
      const rest = get().stores.filter((x) => x.id !== id);
      const active = get().activeStoreId === id ? (rest[0]?.id ?? null) : get().activeStoreId;
      set({ stores: rest, activeStoreId: active });
      keepSnapshot();
    },

    patchProfile: (p) => {
      const cur = get().profile;
      if (cur) set({ profile: { ...cur, ...p } });
      keepSnapshot();
    },

    setRecovering: (on) => set({ recovering: on }),
  };
});

/** The business the owner is currently working in. */
export function useActiveStore(): Store | null {
  return useSession((s) => s.stores.find((x) => x.id === s.activeStoreId) ?? null);
}
