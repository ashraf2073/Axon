/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Test doubles for src/api/* and src/lib/supabase, backed by test/fakeBackend.
 * They are typed against the real modules, so if a real function changes shape
 * the type-check of the test folder fails and the double is updated with it.
 */
import { AppError, EmailNotConfirmed, ReauthNeeded } from '../src/lib/errors';
import { normalizePhone } from '../supabase/functions/axon-walkin/walkin';
import { toDateKey } from '../src/lib/format';
import type * as AccountReal from '../src/api/account';
import type * as ChatReal from '../src/api/chat';
import type * as ModerationReal from '../src/api/moderation';
import type * as ReviewsReal from '../src/api/reviews';
import type * as CustomerReal from '../src/api/customer';
import type * as OAuthReal from '../src/api/oauth';
import type * as OwnerReal from '../src/api/owner';
import type { AdminAccount, AdminAppeal, AdminChatReport, AdminSanction, AdminVerification, MyReview, MyStanding, ReviewableOrder, SanctionKind, Standing, StoreReviews, Analytics, ChatDetail, ChatMessage, ChatSummary, Expense, Feedback, NearbyStore, Order, OrderItem, Product, Sale, ShopProduct, VerificationState } from '../src/types';
import { backend, emitAuth, nextId, type FakeConversation, type FakeMessage, type FakeSanction, type FakeVerification } from './fakeBackend';

const NOW = () => new Date().toISOString();
const round2 = (n: number) => Math.round(n * 100) / 100;
const need = <T>(v: T | undefined | null, msg: string): T => {
  if (v === undefined || v === null) throw new AppError(msg);
  return v;
};
const uid = () => need(backend.session?.user.id, 'Sign in first');
const netError = () => new Error('Network request failed');

/** While the pretend connection is down, every call fails the way a real one does. */
function guard<T extends Record<string, (...args: any[]) => Promise<any>>>(api: T): T {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(api)) {
    out[name] = async (...args: unknown[]) => {
      if (backend.offline) throw netError();
      return fn(...args);
    };
  }
  return out as T;
}

/** The cloud does the work but the reply is lost on the way back (a weak signal). */
function maybeLoseReply() {
  if (backend.loseNextReply) {
    backend.loseNextReply = false;
    throw netError();
  }
}
const ownsStore = (storeId: string) => backend.stores.some((s) => s.id === storeId && s.owner_id === uid());
const code = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

// --------------------------------------------------- actions against accounts
// The same rules as axon_standing, axon_guard_write and axon_admin_moderate in supabase/schema.sql.

const LEVEL: Record<SanctionKind, number> = { restrict: 1, suspend: 2, ban: 3 };
const isLive = (s: FakeSanction) => !s.lifted_at && (!s.ends_at || Date.parse(s.ends_at) > Date.now());
const liveSanctions = (userId: string) => backend.sanctions.filter((s) => s.user_id === userId && isLive(s));
function standingOf(userId: string): Standing {
  const top = Math.max(0, ...liveSanctions(userId).map((s) => LEVEL[s.kind]));
  return top === 3 ? 'banned' : top === 2 ? 'suspended' : top === 1 ? 'restricted' : 'good';
}
/** A business is hidden from customers while its owner is suspended or banned. */
const ownerVisible = (ownerId: string) => !liveSanctions(ownerId).some((s) => s.kind !== 'restrict');
/** Every change a person makes is stopped when their account is under any action. */
function guardWrite() {
  const st = standingOf(uid());
  if (st === 'restricted') throw new AppError('Your account is restricted. You can only download your data and ask for a review.');
  if (st === 'suspended') throw new AppError('Your account is suspended. You can ask for a review.');
  if (st === 'banned') throw new AppError('Your account is banned. You can ask for a review.');
}

// ------------------------------------------------------- verification rules
// The same rules as the verification functions in supabase/schema.sql.

const DAY = 86400000;
const effectiveStatus = (r: FakeVerification): FakeVerification['status'] =>
  r.status === 'pending' && Date.parse(r.submitted_at) <= Date.now() - 30 * DAY ? 'expired' : r.status;
const lastRequest = (storeId: string) =>
  backend.verifications.filter((r) => r.store_id === storeId).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))[0];
const onDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const emailOf = (ownerId: string) => backend.profiles.find((p) => p.id === ownerId)?.email ?? '';

function verificationState(storeId: string): VerificationState {
  const store = need(backend.stores.find((s) => s.id === storeId && s.owner_id === uid()), 'That business is not yours');
  const last = lastRequest(storeId);
  const canApply = !store.verified && (!last || Date.parse(last.submitted_at) <= Date.now() - 30 * DAY);
  return {
    verified: store.verified,
    verified_at: store.verified_at,
    can_apply: canApply,
    next_try_at: last ? new Date(Date.parse(last.submitted_at) + 30 * DAY).toISOString() : null,
    server_now: NOW(),
    request: last
      ? {
          id: last.id,
          status: effectiveStatus(last),
          submitted_at: last.submitted_at,
          decided_at: last.decided_at,
          decision_note: last.decision_note,
          submitted_email_sent: !!last.emailed_submitted_at,
          files_removed: false,
        }
      : null,
  };
}

const km = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
};

// ---------------------------------------------------------------- supabase

const channelStub: any = { on: () => channelStub, subscribe: () => channelStub };

export const supabase: any = {
  auth: {
    getSession: async () => {
      if (backend.offline && backend.tokenExpired) {
        return { data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Network request failed' } };
      }
      return { data: { session: backend.session }, error: null };
    },
    onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
      backend.listeners.add(cb as any);
      setTimeout(() => cb('INITIAL_SESSION', backend.session), 0);
      return { data: { subscription: { unsubscribe: () => backend.listeners.delete(cb as any) } } };
    },
    signOut: async (opts?: { scope?: string }) => {
      backend.lastSignOutScope = opts?.scope ?? 'global';
      backend.session = null;
      emitAuth('SIGNED_OUT');
      return { error: null };
    },
    startAutoRefresh: async () => undefined,
    stopAutoRefresh: async () => undefined,
  },
  from: (table: string) => {
    if (table !== 'axon_profiles') throw new Error(`fake supabase: table ${table} is not faked`);
    let patch: Record<string, unknown> | null = null;
    let id: string | null = null;
    const api: any = {
      select: () => api,
      update: (p: Record<string, unknown>) => {
        patch = p;
        return api;
      },
      eq: (_col: string, value: string) => {
        id = value;
        return api;
      },
      maybeSingle: async () =>
        backend.offline
          ? { data: null, error: { message: 'TypeError: Network request failed' } }
          : { data: backend.profiles.find((p) => p.id === id) ?? null, error: null },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const row = backend.profiles.find((p) => p.id === id);
        if (patch && row) Object.assign(row, patch);
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      },
    };
    return api;
  },
  channel: () => channelStub,
  removeChannel: async () => 'ok',
  storage: {
    from: () => ({
      list: async () => ({ data: [], error: null }),
      remove: async () => ({ data: [], error: null }),
      upload: async () => ({ data: {}, error: null }),
      getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn.test/${p}` } }),
    }),
  },
};

// ----------------------------------------------------------------- account

export const accountApi: typeof AccountReal = guard({
  signUp: async (input) => {
    if (backend.accounts.some((a) => a.email === input.email.trim().toLowerCase())) {
      throw new AppError('An account with this email already exists. Try logging in instead.');
    }
    const id = nextId(input.role);
    backend.accounts.push({ id, email: input.email.trim().toLowerCase(), password: input.password });
    backend.profiles.push({
      id,
      role: input.role,
      full_name: input.fullName.trim(),
      phone: input.phone.trim(),
      email: input.email.trim().toLowerCase(),
      date_format: 'DD/MM/YYYY',
      consent_at: null,
      consent_contact: false,
    });
    if (backend.requireConfirm) {
      const e = input.email.trim().toLowerCase();
      backend.unconfirmed.push(e);
      backend.emailCodes[e] = '123456';
      return { needsConfirmation: true };
    }
    return { needsConfirmation: false };
  },
  passwordLogin: async (email, password) => {
    const acc = backend.accounts.find((a) => a.email === email.trim().toLowerCase());
    if (!acc || acc.password !== password) throw new AppError('Wrong email or password.');
    if (backend.unconfirmed.includes(acc.email)) {
      throw new EmailNotConfirmed('Please confirm your email first. We can send you a code to do it.');
    }
    backend.session = { user: { id: acc.id, email: acc.email } };
    emitAuth('SIGNED_IN');
  },
  enterShop: async (input) => {
    if (backend.walkinDown) throw new AppError('A helper on the server is not switched on yet. The Axon admin needs to run "Deploy functions" in GitHub, Actions.');
    const phone = normalizePhone(input.phone);
    if (!phone) throw new AppError('Enter your phone number, for example 0712 345 678.');
    if (input.name.trim().length < 2) throw new AppError('Enter your name.');
    if (input.password.length < 6) throw new AppError('Your password needs at least 6 characters.');
    const known = backend.walkins[phone];
    if (known) {
      if (known.lockedUntil > Date.now()) throw new AppError('Too many wrong tries for this number. Try again in 15 minutes.');
      if (known.password !== input.password) {
        known.failed += 1;
        if (known.failed >= 5) {
          known.failed = 0;
          known.lockedUntil = Date.now() + 15 * 60000;
          throw new AppError('Too many wrong tries for this number. Try again in 15 minutes.');
        }
        const left = 5 - known.failed;
        throw new AppError(`That password does not match this phone number. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
      }
      known.failed = 0;
      const profile = need(backend.profiles.find((p) => p.id === known.id), 'Account missing');
      if (known.mustChange) {
        // a temporary password from the shop: nobody gets in until the customer chooses their own
        if (Date.now() - (known.resetAt ?? 0) > 24 * 3600000) throw new AppError('That temporary password has expired. Ask the shop for a new one.');
        if (!input.newPassword) return { isNew: false, name: profile.full_name, code: '', mustChange: true };
        if (input.newPassword.length < 6) throw new AppError('Your new password needs at least 6 characters.');
        if (input.newPassword === input.password) throw new AppError('Choose a new password that is different from the temporary one.');
        known.password = input.newPassword;
        known.mustChange = false;
        known.resetAt = undefined;
      }
      backend.session = { user: { id: profile.id, email: profile.email } };
      emitAuth('SIGNED_IN');
      return { isNew: false, name: profile.full_name, code: profile.customer_code ?? '' };
    }
    const id = nextId('customer');
    const email = `w${phone}@walkin.test`;
    backend.accounts.push({ id, email, password: `walkin-${input.password}` });
    backend.walkins[phone] = { id, password: input.password, failed: 0, lockedUntil: 0 };
    const profile = {
      id,
      role: 'customer' as const,
      full_name: input.name.trim(),
      phone,
      email,
      date_format: 'DD/MM/YYYY' as const,
      consent_at: null,
      consent_contact: false,
      customer_code: `C-${String(backend.profiles.length + 1).padStart(6, '0')}`,
      walkin: true,
    };
    backend.profiles.push(profile);
    backend.session = { user: { id, email } };
    emitAuth('SIGNED_IN');
    return { isNew: true, name: profile.full_name, code: profile.customer_code };
  },
  changePassword: async (pw, code) => {
    if (backend.requireReauth) {
      if (!code) throw new ReauthNeeded('For your safety we emailed you a code. Enter it below to confirm it is you.');
      if (code !== backend.reauthCode) {
        throw new AppError('That code is wrong or has expired. Check the newest email, or ask for a new code.');
      }
    }
    const acc = backend.accounts.find((a) => a.id === uid());
    if (acc) acc.password = pw;
  },
  requestReauthCode: async () => {
    backend.reauthCode = '654321';
  },
  resendSignupCode: async (email) => {
    const e = email.trim().toLowerCase();
    if (backend.unconfirmed.includes(e)) backend.emailCodes[e] = '123456';
  },
  confirmSignupCode: async (email, code) => {
    const e = email.trim().toLowerCase();
    const acc = backend.accounts.find((a) => a.email === e);
    if (!acc || backend.emailCodes[e] !== code.replace(/\s+/g, '')) {
      throw new AppError('That code is wrong or has expired. Check the newest email, or ask for a new code.');
    }
    delete backend.emailCodes[e];
    backend.unconfirmed = backend.unconfirmed.filter((x) => x !== e);
    backend.session = { user: { id: acc.id, email: acc.email } };
    emitAuth('SIGNED_IN');
  },
  updateProfile: async (userId, patch) => {
    const row = backend.profiles.find((p) => p.id === userId);
    if (row) Object.assign(row, patch);
  },
  requestResetCode: async (email) => {
    if (backend.offline) throw new AppError('No internet connection. Check your data or Wi-Fi and try again.');
    const e = email.trim().toLowerCase();
    // like the real service, the answer is the same whether or not the email has an account
    if (backend.accounts.some((a) => a.email === e)) backend.resetCodes[e] = '123456';
  },
  resetWithCode: async (email, code, newPassword) => {
    if (backend.offline) throw new AppError('No internet connection. Check your data or Wi-Fi and try again.');
    const e = email.trim().toLowerCase();
    const acc = backend.accounts.find((a) => a.email === e);
    if (!acc || backend.resetCodes[e] !== code.replace(/\s+/g, '')) {
      throw new AppError('That code is wrong or has expired. Check the newest email, or ask for a new code.');
    }
    // the real service logs the person in for a moment once the code checks out
    backend.session = { user: { id: acc.id, email: acc.email } };
    emitAuth('SIGNED_IN');
    await new Promise((r) => setTimeout(r, 30));
    acc.password = newPassword;
    delete backend.resetCodes[e];
    backend.session = null;
    emitAuth('SIGNED_OUT');
  },
  submitFeedback: async (input) => {
    backend.feedback.push({
      id: nextId('fb'),
      user_id: uid(),
      type: input.type,
      priority: input.priority,
      message: input.message.trim(),
      status: 'new',
      role: backend.profiles.find((p) => p.id === uid())?.role ?? '',
      store_name: '',
      created_at: NOW(),
    });
  },
  myFeedback: async () => backend.feedback.filter((f) => f.user_id === uid()) as Feedback[],
  adminCall: async <T = unknown>(c: string, action: string, args: Record<string, unknown> = {}): Promise<T> => {
    if (c !== backend.adminCode) throw new AppError('Wrong passcode.');
    switch (action) {
      case 'login':
        return undefined as T;
      case 'stats':
        return {
          owners: backend.profiles.filter((p) => p.role === 'owner').length,
          customers: backend.profiles.filter((p) => p.role === 'customer').length,
          stores: backend.stores.length,
          products: backend.products.length,
          orders: backend.orders.length,
          feedback: backend.feedback.reduce<Record<string, number>>((m, f) => ({ ...m, [f.status]: (m[f.status] ?? 0) + 1 }), {}),
        } as T;
      case 'list_feedback':
        return backend.feedback as T;
      case 'set_status': {
        const f = need(backend.feedback.find((x) => x.id === args.id), 'That item no longer exists.');
        f.status = args.status as Feedback['status'];
        return undefined as T;
      }
      case 'delete_feedback':
        backend.feedback = backend.feedback.filter((x) => x.id !== args.id);
        return undefined as T;
      case 'list_verifications':
        return backend.verifications
          .filter((r) => effectiveStatus(r) === 'pending' || (r.decided_at && Date.parse(r.decided_at) > Date.now() - 60 * DAY))
          .map((r) => {
            const st = need(backend.stores.find((x) => x.id === r.store_id), 'Store not found');
            const ow = need(backend.profiles.find((p) => p.id === r.owner_id), 'Owner not found');
            return {
              ...r,
              status: effectiveStatus(r),
              expires_at: new Date(Date.parse(r.submitted_at) + 30 * DAY).toISOString(),
              store_name: st.name,
              store_kind: st.kind,
              store_code: st.code,
              store_location: st.location,
              store_phone: st.phone,
              lat: st.lat,
              lng: st.lng,
              owner_name: ow.full_name,
              owner_email: ow.email,
              owner_phone: ow.phone,
            } as AdminVerification;
          }) as T;
      case 'decide_verification': {
        const r = need(backend.verifications.find((x) => x.id === args.id), 'That item no longer exists.');
        if (effectiveStatus(r) === 'expired') throw new AppError('This request is older than 30 days, so it counts as declined. The owner can apply again.');
        if (r.status !== 'pending') throw new AppError('This request was already decided.');
        r.status = args.decision === 'approve' ? 'approved' : 'rejected';
        r.decided_at = NOW();
        r.decision_note = String(args.note ?? '');
        if (r.status === 'approved') {
          const st = need(backend.stores.find((x) => x.id === r.store_id), 'Store not found');
          st.verified = true;
          st.verified_at = NOW();
        }
        return undefined as T;
      }
      case 'list_chat_reports':
        return [...backend.chatReports]
          .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.created_at.localeCompare(a.created_at))
          .map((r): AdminChatReport => {
            const conv = need(backend.conversations.find((c) => c.id === r.conversation_id), 'Chat not found');
            const st = need(backend.stores.find((x) => x.id === conv.store_id), 'Store not found');
            const cu = need(backend.profiles.find((x) => x.id === conv.customer_id), 'Customer not found');
            return {
              id: r.id,
              status: r.status,
              reason: r.reason,
              reporter_role: r.reporter_role,
              created_at: r.created_at,
              decided_at: r.decided_at,
              decision_note: r.decision_note,
              conversation_id: r.conversation_id,
              store_name: st.name,
              store_code: st.code,
              customer_name: cu.full_name,
              customer_code: cu.customer_code ?? null,
              message_count: backend.messages.filter((m) => m.conversation_id === r.conversation_id).length,
            };
          }) as T;
      case 'decide_chat_report': {
        const r = need(backend.chatReports.find((x) => x.id === args.id), 'That item no longer exists.');
        if (r.status !== 'open') throw new AppError('This request was already decided.');
        const authorize = args.decision === 'authorize';
        r.status = authorize ? 'authorized' : 'dismissed';
        r.decided_at = NOW();
        r.decision_note = String(args.note ?? '');
        backend.chatAudit.push({ report_id: r.id, action: authorize ? 'authorized' : 'dismissed', detail: r.decision_note, at: NOW() });
        if (authorize) {
          chatInsert(r.conversation_id, null, 'system', 'system', 'A report was filed about this chat. The AXON administrators may now read it, including deleted messages.');
        }
        return undefined as T;
      }
      case 'read_chat': {
        const r = need(backend.chatReports.find((x) => x.id === args.id), 'That item no longer exists.');
        if (r.status !== 'authorized') throw new AppError('A chat can only be read after its report is authorized.');
        const conv = need(backend.conversations.find((c) => c.id === r.conversation_id), 'Chat not found');
        const msgs = backend.messages.filter((m) => m.conversation_id === conv.id);
        backend.chatAudit.push({ report_id: r.id, action: 'read', detail: `${msgs.length} messages`, at: NOW() });
        return {
          report: { id: r.id, reason: r.reason, reporter_role: r.reporter_role, message_id: r.message_id, created_at: r.created_at },
          store_name: need(backend.stores.find((x) => x.id === conv.store_id), 'Store not found').name,
          customer_name: need(backend.profiles.find((x) => x.id === conv.customer_id), 'Customer not found').full_name,
          customer_code: backend.profiles.find((x) => x.id === conv.customer_id)?.customer_code ?? null,
          messages: msgs.map((m) => ({
            id: m.id,
            sender_role: m.sender_role,
            kind: m.kind,
            body: m.body,
            order_code: m.order_id ? (backend.orders.find((o) => o.id === m.order_id)?.code ?? null) : null,
            created_at: m.created_at,
            deleted_at: m.deleted_at,
          })),
        } as T;
      }
      case 'close_chat_report': {
        const r = need(backend.chatReports.find((x) => x.id === args.id), 'That item no longer exists.');
        if (r.status !== 'authorized') throw new AppError('This request was already decided.');
        r.status = 'closed';
        backend.chatAudit.push({ report_id: r.id, action: 'closed', detail: String(args.note ?? ''), at: NOW() });
        return undefined as T;
      }
      case 'chat_audit':
        return backend.chatAudit.filter((a) => a.report_id === args.id).map(({ action, detail, at }) => ({ action, detail, at })) as T;
      case 'list_reviews': {
        const q = String(args.q ?? '').trim().toLowerCase();
        return [...backend.reviews]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((r) => {
            const s = backend.stores.find((x) => x.id === r.store_id);
            const p = backend.profiles.find((x) => x.id === r.customer_id);
            return {
              id: r.id,
              rating: r.rating,
              comment: r.comment,
              created_at: r.created_at,
              store_id: r.store_id,
              store_name: s?.name ?? '',
              reviewer: p?.full_name ?? '',
              reviewer_email: p?.email ?? '',
              hidden: !!r.hidden_at,
              hidden_reason: r.hidden_reason ?? '',
            };
          })
          .filter((r) => !q || [r.store_name, r.comment, r.reviewer, r.reviewer_email].some((v) => v.toLowerCase().includes(q)))
          .slice(0, 40) as T;
      }
      case 'hide_review':
      case 'show_review': {
        const r = need(backend.reviews.find((x) => x.id === args.id), 'That item no longer exists.');
        if (action === 'hide_review') {
          const reason = String(args.reason ?? '').trim();
          if (reason.length < 5) throw new AppError('Write the reason, at least 5 characters. The person will read it.');
          if (r.hidden_at) throw new AppError('This request was already decided.');
          r.hidden_at = NOW();
          r.hidden_reason = reason;
        } else {
          if (!r.hidden_at) throw new AppError('This request was already decided.');
          r.hidden_at = null;
          r.hidden_reason = '';
        }
        refreshRating(r.store_id);
        return { id: r.id } as T;
      }
      case 'find_accounts': {
        const q = String(args.q ?? '').trim().toLowerCase();
        if (q.length < 3) throw new AppError('The request was not valid.');
        const digits = q.replace(/\D/g, '');
        return backend.profiles
          .filter(
            (p) =>
              p.full_name.toLowerCase().includes(q) ||
              p.email.toLowerCase().includes(q) ||
              (digits.length >= 6 && p.phone.replace(/\D/g, '').includes(digits)) ||
              (p.customer_code ?? '').toLowerCase() === q ||
              backend.stores.some((s) => s.owner_id === p.id && (s.name.toLowerCase().includes(q) || s.code.toLowerCase() === q)),
          )
          .slice(0, 20)
          .map((p): AdminAccount => ({
            id: p.id,
            role: p.role,
            full_name: p.full_name,
            email: p.email,
            phone: p.phone,
            customer_code: p.customer_code ?? null,
            walkin: !!p.walkin,
            created_at: NOW(),
            standing: standingOf(p.id),
            stores: backend.stores.filter((s) => s.owner_id === p.id).map((s) => s.name),
            actions: backend.sanctions.filter((x) => x.user_id === p.id).length,
          })) as T;
      }
      case 'sanction': {
        const kind = String(args.kind) as SanctionKind;
        const reason = String(args.reason ?? '').trim();
        const days = args.days == null ? null : Number(args.days);
        if (!(kind in LEVEL)) throw new AppError('The request was not valid.');
        if (reason.length < 5) throw new AppError('Write the reason, at least 5 characters. The person will read it.');
        if (kind === 'suspend' && days === null) throw new AppError('Choose how many days the suspension lasts.');
        const person = need(backend.profiles.find((p) => p.id === args.user_id), 'That account no longer exists.');
        if (liveSanctions(person.id).some((x) => LEVEL[x.kind] >= LEVEL[kind])) {
          throw new AppError('This account already has an equal or stronger action. Lift it first, or choose a stronger one.');
        }
        liveSanctions(person.id).forEach((x) => {
          x.lifted_at = NOW();
          x.lifted_note = `Replaced by a ${kind}`;
        });
        const row: FakeSanction = {
          id: nextId('sanc'),
          user_id: person.id,
          kind,
          reason,
          email_key: person.walkin ? '' : person.email.toLowerCase(),
          phone_key: normalizePhone(person.phone) ?? '',
          created_at: NOW(),
          ends_at: kind === 'ban' || days === null ? null : new Date(Date.now() + days * DAY).toISOString(),
          evade_until: kind === 'restrict' ? null : new Date(Date.now() + 30 * DAY).toISOString(),
          lifted_at: null,
          lifted_note: '',
          evasion_of: null,
        };
        backend.sanctions.push(row);
        return { id: row.id, kind: row.kind, ends_at: row.ends_at } as T;
      }
      case 'list_sanctions':
        return [...backend.sanctions]
          .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.created_at.localeCompare(a.created_at))
          .map((x): AdminSanction => {
            const p = backend.profiles.find((q) => q.id === x.user_id);
            return {
              id: x.id,
              kind: x.kind,
              reason: x.reason,
              created_at: x.created_at,
              ends_at: x.ends_at,
              lifted_at: x.lifted_at,
              lifted_note: x.lifted_note,
              evade_until: x.evade_until,
              evasion: !!x.evasion_of,
              live: isLive(x),
              user_id: x.user_id,
              full_name: p?.full_name ?? '',
              role: p?.role ?? null,
              email: p?.email ?? x.email_key,
              phone: p?.phone ?? x.phone_key,
              account_deleted: x.user_id === null,
              open_appeals: backend.appeals.filter((a) => a.sanction_id === x.id && a.status === 'open').length,
            };
          }) as T;
      case 'list_appeals':
        return [...backend.appeals]
          .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.created_at.localeCompare(a.created_at))
          .map((a): AdminAppeal => {
            const x = need(backend.sanctions.find((s) => s.id === a.sanction_id), 'Action not found');
            const p = backend.profiles.find((q) => q.id === x.user_id);
            return {
              id: a.id,
              status: a.status,
              message: a.message,
              created_at: a.created_at,
              decided_at: a.decided_at,
              decision_note: a.decision_note,
              sanction_id: x.id,
              kind: x.kind,
              reason: x.reason,
              sanction_at: x.created_at,
              ends_at: x.ends_at,
              evasion: !!x.evasion_of,
              full_name: p?.full_name ?? '',
              role: p?.role ?? null,
              email: p?.email ?? x.email_key,
              phone: p?.phone ?? x.phone_key,
            };
          }) as T;
      case 'lift_sanction': {
        const x = need(backend.sanctions.find((s) => s.id === args.id), 'That item no longer exists.');
        if (!isLive(x)) throw new AppError('This request was already decided.');
        x.lifted_at = NOW();
        x.lifted_note = String(args.note ?? '');
        backend.appeals.filter((a) => a.sanction_id === x.id && a.status === 'open').forEach((a) => {
          a.status = 'granted';
          a.decided_at = NOW();
          a.decision_note = x.lifted_note;
        });
        return undefined as T;
      }
      case 'decide_appeal': {
        const a = need(backend.appeals.find((r) => r.id === args.id), 'That item no longer exists.');
        if (a.status !== 'open') throw new AppError('This request was already decided.');
        const grant = args.decision === 'grant';
        a.status = grant ? 'granted' : 'denied';
        a.decided_at = NOW();
        a.decision_note = String(args.note ?? '');
        if (grant) {
          const x = backend.sanctions.find((s) => s.id === a.sanction_id);
          if (x && !x.lifted_at) {
            x.lifted_at = NOW();
            x.lifted_note = `Review granted${a.decision_note ? `: ${a.decision_note}` : ''}`;
          }
        }
        return { id: a.id, status: a.status } as T;
      }
      case 'change_code':
        if (String(args.new_code).length < 8) throw new AppError('The new passcode must be 8 to 64 characters.');
        backend.adminCode = String(args.new_code);
        return undefined as T;
      default:
        throw new AppError('The admin request failed.');
    }
  },
  claimRole: async (role) => {
    const acc = need(backend.accounts.find((a) => a.id === uid()), 'Sign in first');
    const profile = need(backend.profiles.find((p) => p.id === acc.id), 'Sign in first');
    if (profile.role === role) return true;
    if (!acc.provider || backend.stores.some((s) => s.owner_id === acc.id)) return false;
    profile.role = role;
    return true;
  },
  adminVerificationFiles: async (c, id) => {
    if (c !== backend.adminCode) throw new AppError('Wrong passcode.');
    const r = need(backend.verifications.find((x) => x.id === id), 'That item no longer exists.');
    const link = (path: string) => ({ path, url: `https://files.test/${path}` });
    return { photos: r.photo_paths.map(link), docs: r.doc_paths.map(link) };
  },
  adminSendDecisionEmail: async (c, id, force = false) => {
    if (c !== backend.adminCode) throw new AppError('Wrong passcode.');
    const r = need(backend.verifications.find((x) => x.id === id), 'That item no longer exists.');
    if (backend.emailsBroken) throw new AppError('The email service is not answering.');
    if (r.emailed_decided_at && !force) return;
    backend.emails.push({ kind: 'decided', to: emailOf(r.owner_id), id });
    r.emailed_decided_at = NOW();
  },
  deleteMyAccount: async () => {
    const id = uid();
    backend.profiles = backend.profiles.filter((p) => p.id !== id);
    backend.accounts = backend.accounts.filter((a) => a.id !== id);
    backend.stores = backend.stores.filter((s) => s.owner_id !== id);
  },
});

// ------------------------------------------------------------------- owner

/**
 * The same two rules as axon_analytics in supabase/schema.sql: a sale is counted by the moment it
 * happened, an expense by its calendar day in the phone's time zone. Comparing both as plain text
 * is wrong, because '2026-11-01' sorts before '2026-11-01T00:00:00.000Z': on the 1st of a month in
 * UTC an expense dated that day fell outside "this month" (and the build failed that day).
 */
function analyticsFor(storeId: string, from: string | null, to: string | null): Analytics {
  const fromAt = from ? new Date(from).getTime() : -Infinity;
  const toAt = to ? new Date(to).getTime() : Infinity;
  const fromDay = from ? toDateKey(new Date(from)) : null;
  const toDay = to ? toDateKey(new Date(to)) : null;
  const saleInRange = (iso: string) => {
    const at = new Date(iso).getTime();
    return at >= fromAt && at < toAt;
  };
  const dayInRange = (day: string) => (!fromDay || day >= fromDay) && (!toDay || day < toDay);
  const sales = backend.sales.filter((s) => s.store_id === storeId && saleInRange(s.sold_at));
  const exps = backend.expenses.filter((e) => e.store_id === storeId && dayInRange(e.spent_on));
  const byProduct = new Map<string, { name: string; units: number; revenue: number }>();
  sales.forEach((s) => {
    const cur = byProduct.get(s.product_name) ?? { name: s.product_name, units: 0, revenue: 0 };
    cur.units += Number(s.qty);
    cur.revenue += Number(s.total);
    byProduct.set(s.product_name, cur);
  });
  const byCat = new Map<string, number>();
  exps.forEach((e) => byCat.set(e.category, (byCat.get(e.category) ?? 0) + Number(e.amount)));
  const now = new Date();
  const monthly = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return {
      month: key,
      revenue: backend.sales.filter((s) => s.store_id === storeId && s.sold_at.startsWith(key)).reduce((t, s) => t + Number(s.total), 0),
      expenses: backend.expenses.filter((e) => e.store_id === storeId && e.spent_on.startsWith(key)).reduce((t, e) => t + Number(e.amount), 0),
    };
  });
  const orders = backend.orders.filter((o) => o.store_id === storeId);
  const products = backend.products.filter((p) => p.store_id === storeId);
  return {
    revenue: round2(sales.reduce((t, s) => t + Number(s.total), 0)),
    expenses: round2(exps.reduce((t, e) => t + Number(e.amount), 0)),
    units: sales.reduce((t, s) => t + Number(s.qty), 0),
    sales_count: sales.length,
    monthly,
    top_products: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
    expense_breakdown: [...byCat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    low_stock: products
      .filter((p) => p.track_stock && p.low_alert > 0 && p.stock <= p.low_alert)
      .map((p) => ({ id: p.id, name: p.name, stock: p.stock, low_alert: p.low_alert, unit: p.unit })),
    new_orders: orders.filter((o) => o.status === 'placed').length,
    open_orders: orders.filter((o) => o.status === 'placed' || o.status === 'processing').length,
    product_count: products.length,
  };
}

export const ownerApi: typeof OwnerReal = guard({
  listMyStores: async (ownerId) => backend.stores.filter((s) => s.owner_id === ownerId),
  createStore: async (ownerId, input) => {
    const s = {
      id: nextId('store'),
      owner_id: ownerId,
      code: code('S').slice(0, 8),
      logo_url: null,
      lat: null,
      lng: null,
      located_at: null,
      verified: false,
      verified_at: null,
      delivery_mode: 'none',
      delivery_fee: 0,
      delivery_free_over: 0,
      delivery_note: '',
      created_at: NOW(),
      ...input,
    } as any;
    backend.stores.push(s);
    return s;
  },
  updateStore: async (id, patch) => {
    const s = need(backend.stores.find((x) => x.id === id), 'Store not found');
    Object.assign(s, patch);
    return { ...s };
  },
  deleteStore: async (store) => {
    backend.stores = backend.stores.filter((s) => s.id !== store.id);
    backend.products = backend.products.filter((p) => p.store_id !== store.id);
  },
  getVerification: async (storeId) => verificationState(storeId),
  requestVerification: async (input) => {
    const store = need(backend.stores.find((s) => s.id === input.storeId && s.owner_id === uid()), 'That business is not yours');
    if (store.verified) throw new AppError('This business is already verified');
    const last = lastRequest(store.id);
    if (last && Date.parse(last.submitted_at) > Date.now() - 30 * DAY) {
      throw new AppError(
        effectiveStatus(last) === 'pending'
          ? `Your request is still being considered. If you hear nothing, you can ask again on ${onDay(new Date(Date.parse(last.submitted_at) + 30 * DAY).toISOString())}.`
          : `You asked recently. You can ask again on ${onDay(new Date(Date.parse(last.submitted_at) + 30 * DAY).toISOString())}.`,
      );
    }
    if (input.photos.length < 2) throw new AppError('Add at least 2 clear photos of your business');
    if (input.docs.length < 1) throw new AppError('Add a photo of your business document or your ID');
    const r: FakeVerification = {
      id: nextId('ver'),
      store_id: store.id,
      owner_id: uid(),
      status: 'pending',
      doc_type: input.docType,
      note: input.note,
      photo_paths: input.photos,
      doc_paths: input.docs,
      submitted_at: NOW(),
      decided_at: null,
      decision_note: '',
      emailed_submitted_at: null,
      emailed_decided_at: null,
    };
    backend.verifications.push(r);
    return { id: r.id, submitted_at: r.submitted_at, next_try_at: new Date(Date.parse(r.submitted_at) + 30 * DAY).toISOString() };
  },
  emailVerificationSubmitted: async (id) => {
    const r = need(backend.verifications.find((x) => x.id === id), 'Request not found');
    if (backend.emailsBroken) return false;
    if (!r.emailed_submitted_at) {
      backend.emails.push({ kind: 'submitted', to: emailOf(r.owner_id), id });
      r.emailed_submitted_at = NOW();
    }
    return true;
  },
  listProducts: async (storeId) => backend.products.filter((p) => p.store_id === storeId).map((p) => ({ ...p })),
  listWalkInCustomers: async (storeId) => {
    const store = need(backend.stores.find((s) => s.id === storeId && s.owner_id === uid()), 'This is not your business.');
    const seen = new Map<string, string>();
    backend.orders
      .filter((o) => o.store_id === store.id && o.customer_id && Date.now() - Date.parse(o.created_at) < 90 * DAY)
      .forEach((o) => seen.set(o.customer_id!, o.created_at > (seen.get(o.customer_id!) ?? '') ? o.created_at : seen.get(o.customer_id!)!));
    return [...seen.entries()]
      .map(([id, last]) => ({ p: backend.profiles.find((x) => x.id === id), last }))
      .filter((x) => x.p?.walkin)
      .map(({ p, last }) => {
        const w = Object.values(backend.walkins).find((x) => x.id === p!.id);
        const mine = backend.walkinResets.filter((r) => r.user_id === p!.id && r.store_id === store.id).map((r) => r.at);
        return {
          id: p!.id,
          name: p!.full_name,
          phone: p!.phone,
          customer_code: p!.customer_code ?? null,
          last_order_at: last,
          waiting: !!w?.mustChange && Date.now() - (w.resetAt ?? 0) < 24 * 3600000,
          last_reset_at: mine.length ? new Date(Math.max(...mine)).toISOString() : null,
        };
      })
      .sort((a, b) => b.last_order_at.localeCompare(a.last_order_at));
  },
  resetWalkInPassword: async (storeId, customerId) => {
    const store = need(backend.stores.find((s) => s.id === storeId && s.owner_id === uid()), 'This is not your business.');
    if (standingOf(uid()) !== 'good') throw new AppError('Your account cannot do this right now.');
    const p = backend.profiles.find((x) => x.id === customerId && x.walkin);
    if (!p) throw new AppError('That customer joined online, so they reset their own password by email.');
    if (!backend.orders.some((o) => o.store_id === store.id && o.customer_id === p.id && Date.now() - Date.parse(o.created_at) < 90 * DAY)) {
      throw new AppError('This customer has not ordered from your business in the last 90 days.');
    }
    if (backend.walkinResets.filter((r) => r.user_id === p.id && Date.now() - r.at < DAY).length >= 3) {
      throw new AppError('This password was already reset 3 times today. Try again tomorrow.');
    }
    const w = need(Object.values(backend.walkins).find((x) => x.id === p.id), 'This customer has no in-shop password to reset.');
    const pin = `TEMP${String(backend.walkinResets.length + 1).padStart(4, '7')}`;
    Object.assign(w, { password: pin, mustChange: true, resetAt: Date.now(), failed: 0, lockedUntil: 0 });
    backend.walkinResets.push({ user_id: p.id, store_id: store.id, owner_id: uid(), at: Date.now() });
    return { pin, name: p.full_name, customer_code: p.customer_code ?? null, expires_at: new Date(Date.now() + DAY).toISOString() };
  },
  getOwnProduct: async (id) => ({ ...need(backend.products.find((p) => p.id === id), 'Item not found') }),
  saveProduct: async (storeId, input, id) => {
    if (id) {
      const p = need(backend.products.find((x) => x.id === id), 'Item not found');
      Object.assign(p, input);
      return { ...p };
    }
    const p: Product = { id: nextId('prod'), store_id: storeId, created_at: NOW(), ...input };
    backend.products.push(p);
    return p;
  },
  deleteProduct: async (p) => {
    backend.products = backend.products.filter((x) => x.id !== p.id);
  },
  listSales: async (storeId, limit = 50, offset = 0) =>
    backend.sales
      .filter((s) => s.store_id === storeId)
      .sort((a, b) => b.sold_at.localeCompare(a.sold_at))
      .slice(offset, offset + limit),
  lastSaleAt: async (storeId) => backend.sales.filter((s) => s.store_id === storeId).map((s) => s.sold_at).sort().pop() ?? null,
  recordSale: async (input) => {
    if (!ownsStore(input.storeId)) throw new AppError('You do not own this business');
    const counted = input.clientId ? backend.counted.get(`${input.storeId}|${input.clientId}`) : undefined;
    if (counted) {
      maybeLoseReply();
      return counted as Sale;
    }
    if (!(input.qty > 0)) throw new AppError('Quantity must be more than zero');
    const p = need(backend.products.find((x) => x.id === input.productId && x.store_id === input.storeId), 'Item not found');
    if (p.track_stock) {
      if (p.stock < input.qty) throw new AppError(`Only ${p.stock} ${p.unit} in stock`);
      p.stock -= input.qty;
    }
    const price = input.price ?? p.price;
    const sale: Sale = {
      id: nextId('sale'),
      store_id: input.storeId,
      product_id: p.id,
      order_id: null,
      product_name: p.name,
      unit: p.unit,
      txn_id: code('TXN'),
      qty: input.qty,
      unit_price: price,
      total: round2(input.qty * price),
      customer: input.customer,
      note: input.note,
      sold_at: (input.soldAt ?? new Date()).toISOString(),
    };
    backend.sales.push(sale);
    if (input.clientId) backend.counted.set(`${input.storeId}|${input.clientId}`, sale);
    maybeLoseReply();
    return sale;
  },
  deleteSale: async (id) => {
    const s = need(backend.sales.find((x) => x.id === id), 'Sale not found');
    const p = backend.products.find((x) => x.id === s.product_id);
    if (p && p.track_stock) p.stock += Number(s.qty);
    backend.sales = backend.sales.filter((x) => x.id !== id);
  },
  listExpenses: async (storeId, limit = 100, offset = 0) =>
    backend.expenses.filter((e) => e.store_id === storeId).sort((a, b) => b.spent_on.localeCompare(a.spent_on)).slice(offset, offset + limit),
  addExpense: async (input) => {
    if (!ownsStore(input.storeId)) throw new AppError('You do not own this business');
    if (input.clientId && backend.counted.has(`${input.storeId}|${input.clientId}`)) {
      maybeLoseReply();
      return;
    }
    const e: Expense = {
      id: nextId('exp'),
      store_id: input.storeId,
      category: input.category,
      description: input.description,
      payee: input.payee,
      amount: input.amount,
      spent_on: input.spentOn,
      created_at: NOW(),
    };
    backend.expenses.push(e);
    if (input.clientId) backend.counted.set(`${input.storeId}|${input.clientId}`, e);
    maybeLoseReply();
  },
  deleteExpense: async (id) => {
    backend.expenses = backend.expenses.filter((e) => e.id !== id);
  },
  listStoreOrders: async (storeId) =>
    backend.orders.filter((o) => o.store_id === storeId).sort((a, b) => b.created_at.localeCompare(a.created_at)),
  approvePayment: async (id) => {
    const o = need(backend.orders.find((x) => x.id === id), 'Order not found');
    if (!ownsStore(o.store_id)) throw new AppError('Not allowed');
    if (o.status !== 'placed' && o.status !== 'processing') {
      throw new AppError(`An order that is ${o.status} cannot have its payment approved`);
    }
    if (o.payment_status === 'approved') return;
    o.payment_status = 'approved';
    o.payment_approved_at = NOW();
    if (o.status === 'placed') o.status = 'processing';
    o.updated_at = NOW();
  },
  setOrderStatus: async (id, status) => {
    const o = need(backend.orders.find((x) => x.id === id), 'Order not found');
    const allowed =
      (o.status === 'placed' && ['processing', 'complete', 'cancelled'].includes(status)) ||
      (o.status === 'processing' && ['complete', 'cancelled'].includes(status)) ||
      (o.status === 'complete' && status === 'cancelled');
    if (!allowed) throw new AppError(`An order that is ${o.status} cannot be set to ${status}`);
    if (status === 'complete') {
      (o.items ?? []).forEach((it) =>
        backend.sales.push({
          id: nextId('sale'),
          store_id: o.store_id,
          product_id: it.product_id,
          order_id: o.id,
          product_name: it.name,
          unit: it.unit,
          txn_id: o.code,
          qty: it.qty,
          unit_price: it.price,
          total: round2(it.qty * it.price),
          customer: o.customer_name,
          note: `Store order - ${o.pay_method}`,
          sold_at: NOW(),
        }),
      );
    } else if (status === 'cancelled') {
      if (o.status === 'complete') backend.sales = backend.sales.filter((s) => s.order_id !== o.id);
      (o.items ?? []).forEach((it) => {
        const p = backend.products.find((x) => x.id === it.product_id);
        if (p && p.track_stock) p.stock += Number(it.qty);
      });
    }
    o.status = status;
    if (status === 'complete' && o.payment_status !== 'approved') {
      o.payment_status = 'approved';
      o.payment_approved_at = NOW();
    }
    o.updated_at = NOW();
  },
  getAnalytics: async (storeId, from = null, to = null) => {
    if (!ownsStore(storeId)) throw new AppError('You do not own this business');
    return analyticsFor(storeId, from, to);
  },
});

// ---------------------------------------------------------------- customer

/** An item as a customer gets it: the same words as axon_shop_item, with no stock, cost or threshold. */
const shopItem = (p: Product): ShopProduct => {
  const { cost: _cost, stock, low_alert, track_stock, ...rest } = p;
  const state = !track_stock ? 'available' : stock <= 0 ? 'out' : low_alert > 0 && stock <= low_alert ? 'low' : 'available';
  return { ...rest, stock_state: state };
};
const storeBrief = (storeId: string) => {
  const s = need(backend.stores.find((x) => x.id === storeId), 'Store not found');
  return { id: s.id, name: s.name, currency: s.currency, phone: s.phone, payment_info: s.payment_info, logo_url: s.logo_url, verified: s.verified };
};

export const customerApi: typeof CustomerReal = guard({
  pickShops: async (q, pos) => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const dist = (s: { lat: number | null; lng: number | null }) =>
      pos && s.lat !== null && s.lng !== null
        ? Math.round(km(pos.lat, pos.lng, s.lat, s.lng) * 100) / 100
        : null;
    return backend.stores
      .filter((s) => ownerVisible(s.owner_id))
      .filter((s) => words.every((w) => s.name.toLowerCase().includes(w) || s.location.toLowerCase().includes(w) || s.code.toLowerCase() === w))
      .map((s) => ({ id: s.id, name: s.name, kind: s.kind, code: s.code, location: s.location, logo_url: s.logo_url, verified: s.verified, rating_avg: s.rating_avg, rating_count: s.rating_count, distance_km: dist(s) }))
      .sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9) || a.name.localeCompare(b.name))
      .slice(0, 30);
  },
  searchStores: async (q) => {
    const c = q.trim().toLowerCase();
    return backend.stores
      .filter((s) => ownerVisible(s.owner_id) || s.owner_id === backend.session?.user.id)
      .filter((s) => !c || [s.name, s.location, s.description, s.code].some((v) => v.toLowerCase().includes(c)))
      .map((s) => ({ ...s, products: [{ count: backend.products.filter((p) => p.store_id === s.id && p.active).length }] }));
  },
  searchNearby: async (q, lat, lng, radiusKm) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out: NearbyStore[] = [];
    for (const s of backend.stores) {
      if (!ownerVisible(s.owner_id)) continue;
      if (s.lat == null || s.lng == null) continue;
      const d = km(lat, lng, s.lat, s.lng);
      if (d > radiusKm) continue;
      const items = backend.products.filter((p) => p.store_id === s.id && p.active);
      const hit = (w: string) =>
        [s.name, s.location, s.description].some((v) => v.toLowerCase().includes(w)) ||
        s.code.toLowerCase() === w ||
        (s.kind !== 'other' && w.includes(s.kind)) ||
        items.some((p) => p.name.toLowerCase().includes(w) || p.category.toLowerCase().includes(w));
      if (!words.every(hit)) continue;
      const matches = items
        .filter((p) => words.some((w) => p.name.toLowerCase().includes(w) || p.category.toLowerCase().includes(w)))
        .map((p) => p.name)
        .sort()
        .slice(0, 3);
      out.push({ ...s, distance_km: Math.round(d * 100) / 100, item_count: items.length, matches });
    }
    return out.sort((a, b) => a.distance_km - b.distance_km || a.name.localeCompare(b.name));
  },
  searchProducts: async (q) => {
    const c = q.trim().toLowerCase();
    return backend.products
      .filter((p) => p.active && ownerVisible(backend.stores.find((s) => s.id === p.store_id)?.owner_id ?? '') && (!c || p.name.toLowerCase().includes(c) || p.category.toLowerCase().includes(c) || p.description.toLowerCase().includes(c)))
      .map((p) => ({ ...shopItem(p), store: storeBrief(p.store_id) }));
  },
  getStore: async (id) => ({ ...need(backend.stores.find((s) => s.id === id), 'Store not found') }),
  listStoreProducts: async (storeId) => {
    const s = backend.stores.find((x) => x.id === storeId);
    if (!s || !(ownerVisible(s.owner_id) || s.owner_id === backend.session?.user.id)) return [];
    return backend.products.filter((p) => p.store_id === storeId && p.active).map(shopItem);
  },
  getProduct: async (id) => {
    const p = need(backend.products.find((x) => x.id === id && x.active), 'Item not found');
    return { ...shopItem(p), store: storeBrief(p.store_id) };
  },
  wishlistIds: async () => backend.wishlist.filter((w) => w.user === uid()).map((w) => w.product),
  listWishlist: async () =>
    backend.wishlist
      .filter((w) => w.user === uid())
      .map((w) => backend.products.find((p) => p.id === w.product))
      .filter((p): p is Product => !!p && p.active && ownerVisible(backend.stores.find((s) => s.id === p.store_id)?.owner_id ?? ''))
      .map((p) => ({ ...shopItem(p), store: storeBrief(p.store_id) })),
  setWished: async (userId, productId, wished) => {
    backend.wishlist = backend.wishlist.filter((w) => !(w.user === userId && w.product === productId));
    if (wished) backend.wishlist.push({ user: userId, product: productId });
  },
  placeOrder: async (input) => {
    const profile = need(backend.profiles.find((p) => p.id === uid()), 'Sign in to place an order');
    guardWrite();
    if (profile.role !== 'customer') throw new AppError('Only customer accounts can place orders');
    if (input.name.trim().length < 2) throw new AppError('Enter your name');
    if (input.phone.trim().length < 7) throw new AppError('Enter a valid phone number');
    if (!input.items.length) throw new AppError('Your cart is empty');
    const store = need(backend.stores.find((s) => s.id === input.storeId), 'Store not found');
    if (standingOf(store.owner_id) !== 'good') throw new AppError('This business cannot take orders right now.');
    const walkin = profile.walkin === true;
    const fulfilment = walkin ? 'pickup' : (input.fulfilment ?? 'pickup');
    const address = (input.address ?? '').trim();
    if (fulfilment === 'delivery') {
      if (store.delivery_mode === 'none') throw new AppError('This business does not deliver. Please collect your order from the shop.');
      if (address.length < 5) throw new AppError('Enter the place to deliver to');
    }
    const order: Order = {
      id: nextId('order'),
      code: code('ORD'),
      store_id: store.id,
      customer_id: profile.id,
      customer_name: input.name.trim(),
      customer_phone: input.phone.trim(),
      pay_method: input.payMethod,
      notes: input.notes,
      total: 0,
      currency: store.currency,
      status: 'placed',
      payment_status: 'awaiting',
      payment_approved_at: null,
      fulfilment,
      delivery_address: fulfilment === 'delivery' ? address : '',
      delivery_fee: 0,
      customer_code: profile.customer_code ?? '',
      in_shop: walkin,
      created_at: NOW(),
      updated_at: NOW(),
      items: [],
    };
    const items: OrderItem[] = [];
    let total = 0;
    for (const line of input.items) {
      const p = need(backend.products.find((x) => x.id === line.productId && x.store_id === store.id && x.active), 'An item in your cart is no longer available');
      if (p.track_stock && p.stock < line.qty) throw new AppError(`${p.name} does not have enough in stock. Please lower the amount.`);
      if (p.track_stock) p.stock -= line.qty;
      items.push({ id: nextId('oi'), order_id: order.id, product_id: p.id, name: p.name, unit: p.unit, image_url: p.image_url, price: p.price, qty: line.qty });
      total += round2(p.price * line.qty);
    }
    let fee = 0;
    if (fulfilment === 'delivery' && store.delivery_mode === 'paid') {
      fee = store.delivery_free_over > 0 && total >= store.delivery_free_over ? 0 : store.delivery_fee;
    }
    order.items = items;
    order.delivery_fee = fee;
    order.total = round2(total + fee);
    backend.orders.push(order);
    chatOrderNote(order, store.payment_info);
    return { ...order };
  },
  listMyOrders: async (userId) =>
    backend.orders
      .filter((o) => o.customer_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((o) => ({ ...o, store: storeBrief(o.store_id) })),
  getOrderState: async (id) => {
    const o = need(backend.orders.find((x) => x.id === id && x.customer_id === uid()), 'Order not found');
    return { status: o.status, payment_status: o.payment_status };
  },
  cancelMyOrder: async (id) => {
    const o = need(backend.orders.find((x) => x.id === id && x.customer_id === uid()), 'Order not found');
    if (o.status !== 'placed') throw new AppError('You can only cancel an order the store has not accepted yet');
    (o.items ?? []).forEach((it) => {
      const p = backend.products.find((x) => x.id === it.product_id);
      if (p && p.track_stock) p.stock += Number(it.qty);
    });
    o.status = 'cancelled';
  },
});

// ------------------------------------------------------------------ oauth


// -------------------------------------------------------------------- chat

let stamp = 0;
/** Strictly increasing times, so two messages sent in the same millisecond keep their order. */
const tick = () => {
  stamp = Math.max(stamp + 1, Date.now());
  return new Date(stamp).toISOString();
};

function chatInsert(
  conversationId: string,
  senderId: string | null,
  role: FakeMessage['sender_role'],
  kind: FakeMessage['kind'],
  body: string,
  orderId: string | null = null,
): FakeMessage {
  const m: FakeMessage = {
    id: nextId('msg'),
    n: backend.messages.length + 1,
    conversation_id: conversationId,
    sender_id: senderId,
    sender_role: role,
    kind,
    body,
    order_id: orderId,
    created_at: tick(),
    deleted_at: null,
  };
  backend.messages.push(m);
  return m;
}

function chatEnsure(storeId: string, customerId: string): FakeConversation {
  let c = backend.conversations.find((x) => x.store_id === storeId && x.customer_id === customerId);
  if (!c) {
    c = { id: nextId('conv'), store_id: storeId, customer_id: customerId, customer_read: 0, store_read: 0 };
    backend.conversations.push(c);
  }
  return c;
}

/** Every order opens (or continues) the chat and puts the order and how to pay at the top of it. */
function chatOrderNote(o: Order, paymentInfo: string) {
  const store = need(backend.stores.find((s) => s.id === o.store_id), 'Store not found');
  const c = chatEnsure(o.store_id, need(o.customer_id, 'Sign in first'));
  const n = o.items?.length ?? 0;
  const body =
    `Order ${o.code} placed: ${n} ${n === 1 ? 'item' : 'items'}, ` +
    `${o.fulfilment === 'delivery' ? `delivery to ${o.delivery_address}` : 'collect from the business'}. Total ${o.currency} ${o.total}.` +
    (store.delivery_mode === 'arrange' && o.fulfilment === 'delivery' ? '\nThe delivery price is agreed here in the chat.' : '') +
    (paymentInfo.trim() ? `\nHow to pay: ${paymentInfo.trim()}` : '\nThe business will tell you how to pay here.') +
    '\nAfter you pay, tell the business here, with the payment code if you have one.';
  chatInsert(c.id, null, 'system', 'order', body, o.id);
}

const partyOf = (c: FakeConversation): 'customer' | 'owner' | null => {
  const me = uid();
  if (c.customer_id === me) return 'customer';
  const st = backend.stores.find((s) => s.id === c.store_id);
  return st && st.owner_id === me ? 'owner' : null;
};
const myConversation = (id: string) => {
  const c = need(backend.conversations.find((x) => x.id === id), 'You are not part of this chat');
  const party = need(partyOf(c), 'You are not part of this chat');
  return { c, party };
};
const unreadFor = (c: FakeConversation, party: 'customer' | 'owner') =>
  backend.messages.filter(
    (m) =>
      m.conversation_id === c.id &&
      !m.deleted_at &&
      (party === 'customer' ? m.sender_role === 'owner' && m.n > c.customer_read : m.sender_role !== 'owner' && m.n > c.store_read),
  ).length;

export const chatApi: typeof ChatReal = guard({
  openChat: async (storeId, customerId) => {
    const me = uid();
    need(backend.stores.find((s) => s.id === storeId), 'Store not found');
    if (customerId && customerId !== me) {
      const st = backend.stores.find((s) => s.id === storeId)!;
      if (st.owner_id !== me) throw new AppError('Only customers can start a chat with a business');
      if (!backend.orders.some((o) => o.store_id === storeId && o.customer_id === customerId)) throw new AppError('This customer has not ordered from you yet');
      return chatEnsure(storeId, customerId).id;
    }
    const profile = backend.profiles.find((p) => p.id === me);
    if (profile?.role !== 'customer') throw new AppError('Only customers can start a chat with a business');
    return chatEnsure(storeId, me).id;
  },
  listChats: async (storeId) => {
    const me = uid();
    if (storeId && backend.stores.find((s) => s.id === storeId)?.owner_id !== me) throw new AppError('You do not own this business');
    return backend.conversations
      .filter((c) => {
        const st = backend.stores.find((s) => s.id === c.store_id);
        return storeId ? c.store_id === storeId : c.customer_id === me || st?.owner_id === me;
      })
      .map((c): ChatSummary & { sort: number } => {
        const st = need(backend.stores.find((s) => s.id === c.store_id), 'Store not found');
        const cu = need(backend.profiles.find((p) => p.id === c.customer_id), 'Customer not found');
        const msgs = backend.messages.filter((m) => m.conversation_id === c.id);
        const last = msgs[msgs.length - 1];
        return {
          id: c.id,
          store_id: c.store_id,
          store_name: st.name,
          store_logo_url: st.logo_url ?? null,
          store_verified: !!st.verified,
          customer_id: c.customer_id,
          customer_name: cu.full_name,
          customer_code: cu.customer_code ?? null,
          last_at: last?.created_at ?? '',
          last_body: !last ? '' : last.deleted_at ? 'Message deleted' : last.body.slice(0, 120),
          last_sender: last?.sender_role ?? null,
          unread: unreadFor(c, c.customer_id === me ? 'customer' : 'owner'),
          sort: last?.n ?? 0,
        };
      })
      .sort((a, b) => b.sort - a.sort)
      .map(({ sort: _sort, ...row }) => row);
  },
  chatUnread: async () => {
    const me = uid();
    return backend.conversations.reduce((sum, c) => {
      const st = backend.stores.find((s) => s.id === c.store_id);
      if (c.customer_id === me) return sum + unreadFor(c, 'customer');
      if (st?.owner_id === me) return sum + unreadFor(c, 'owner');
      return sum;
    }, 0);
  },
  loadChat: async (conversationId, before, limit = 100) => {
    const { c, party } = myConversation(conversationId);
    const st = need(backend.stores.find((s) => s.id === c.store_id), 'Store not found');
    const cu = need(backend.profiles.find((p) => p.id === c.customer_id), 'Customer not found');
    const all = backend.messages.filter((m) => m.conversation_id === c.id && (!before || m.created_at < before));
    const page = all.slice(-Math.min(Math.max(limit, 1), 200));
    const toRow = (m: FakeMessage): ChatMessage => ({
      id: m.id,
      sender_role: m.sender_role,
      kind: m.kind,
      body: m.deleted_at ? null : m.body,
      deleted: !!m.deleted_at,
      mine: m.sender_id === uid(),
      order_id: m.order_id,
      order_code: m.order_id ? (backend.orders.find((o) => o.id === m.order_id)?.code ?? null) : null,
      created_at: m.created_at,
      status:
        m.sender_id !== uid() ? null : (party === 'customer' ? c.store_read : c.customer_read) >= m.n ? 'seen' : 'sent',
    });
    return {
      conversation: {
        id: c.id,
        role: party,
        store_id: st.id,
        store_name: st.name,
        store_logo_url: st.logo_url ?? null,
        store_verified: !!st.verified,
        store_payment_info: st.payment_info,
        store_phone: st.phone,
        customer_name: cu.full_name,
        customer_code: cu.customer_code ?? null,
      },
      messages: page.map(toRow),
      has_more: all.length > page.length,
    } satisfies ChatDetail;
  },
  sendChat: async (conversationId, body, opts = {}) => {
    const { c, party } = myConversation(conversationId);
    guardWrite();
    const kind = opts.kind ?? 'text';
    if (kind === 'payment' && party !== 'customer') throw new AppError('Only the customer can send a payment message');
    const text = body.trim();
    if (!text) throw new AppError('Write a message first');
    if (text.length > 2000) throw new AppError('That message is too long');
    if (opts.orderId && !backend.orders.some((o) => o.id === opts.orderId && o.store_id === c.store_id && o.customer_id === c.customer_id)) {
      throw new AppError('That order does not belong to this chat');
    }
    const m = chatInsert(c.id, uid(), party, kind, text, opts.orderId ?? null);
    if (party === 'customer') c.customer_read = m.n;
    else c.store_read = m.n;
    return { id: m.id, created_at: m.created_at };
  },
  pushMessage: async (messageId) => {
    backend.pushed.push(messageId);
  },
  markChatRead: async (conversationId) => {
    const { c, party } = myConversation(conversationId);
    const top = backend.messages.reduce((n, m) => (m.conversation_id === c.id ? Math.max(n, m.n) : n), 0);
    if (party === 'customer') c.customer_read = top;
    else c.store_read = top;
  },
  deleteChatMessage: async (messageId) => {
    const m = need(backend.messages.find((x) => x.id === messageId && x.sender_id === uid()), 'You can only delete your own messages');
    if (m.kind !== 'text' && m.kind !== 'payment') throw new AppError('This message cannot be deleted');
    m.deleted_at ??= NOW();
  },
  reportChat: async (conversationId, reason, messageId) => {
    const { c, party } = myConversation(conversationId);
    const why = reason.trim();
    if (why.length < 5) throw new AppError('Tell us what went wrong, in a few words');
    if (backend.chatReports.some((r) => r.conversation_id === c.id && r.reporter_id === uid() && (r.status === 'open' || r.status === 'authorized'))) {
      throw new AppError('You already reported this chat. The AXON team is looking at it.');
    }
    backend.chatReports.push({
      id: nextId('rep'),
      conversation_id: c.id,
      reporter_id: uid(),
      reporter_role: party,
      message_id: messageId ?? null,
      reason: why,
      status: 'open',
      created_at: NOW(),
      decided_at: null,
      decision_note: '',
    });
    backend.chatAudit.push({ report_id: backend.chatReports[backend.chatReports.length - 1].id, action: 'report_filed', detail: `by the ${party}`, at: NOW() });
  },
  registerPushToken: async (token) => {
    backend.pushTokens = backend.pushTokens.filter((t) => t.token !== token);
    backend.pushTokens.push({ token, user_id: uid() });
  },
  unregisterPushToken: async (token) => {
    backend.pushTokens = backend.pushTokens.filter((t) => !(t.token === token && t.user_id === uid()));
  },
});


// ------------------------------------------------- standing, review requests, ratings

export const moderationApi: typeof ModerationReal = guard({
  myStanding: async (): Promise<MyStanding> => {
    const me = uid();
    const live = liveSanctions(me);
    return {
      standing: standingOf(me),
      sanctions: live
        .sort((a, b) => LEVEL[b.kind] - LEVEL[a.kind])
        .map((x) => {
          const mine = backend.appeals.filter((a) => a.sanction_id === x.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
          const last = mine[0] ?? null;
          const denied = mine.find((a) => a.status === 'denied');
          const waitUntil = denied?.decided_at ? Date.parse(denied.decided_at) + 7 * DAY : 0;
          return {
            id: x.id,
            kind: x.kind,
            reason: x.reason,
            created_at: x.created_at,
            ends_at: x.ends_at,
            evasion: !!x.evasion_of,
            appeal: last
              ? { id: last.id, status: last.status, message: last.message, created_at: last.created_at, decided_at: last.decided_at, decision_note: last.decision_note }
              : null,
            next_appeal_at: denied && waitUntil ? new Date(waitUntil).toISOString() : null,
            can_appeal: !mine.some((a) => a.status === 'open') && waitUntil <= Date.now() && mine.length < 5,
          };
        }),
    };
  },
  emailAboutAction: async (_code, ev) => {
    // the same rules as the email function: once each, never to shop-counter accounts or automatic bans
    if (backend.emailsBroken) return { sent: false, problem: 'The email service is not answering.' };
    const sanction =
      ev.event === 'denied'
        ? backend.sanctions.find((s) => s.id === backend.appeals.find((a) => a.id === ev.id)?.sanction_id)
        : backend.sanctions.find((s) => s.id === ev.id);
    const person = backend.profiles.find((p) => p.id === sanction?.user_id);
    if (!sanction || !person || person.walkin || sanction.evasion_of) return { sent: false, problem: null };
    if (ev.event === 'lifted' && /^Replaced by/i.test(sanction.lifted_note)) return { sent: false, problem: null };
    if (backend.emails.some((m) => m.kind === ev.event && m.id === ev.id)) return { sent: false, problem: null };
    backend.emails.push({ kind: ev.event, to: person.email, id: ev.id });
    return { sent: true, problem: null };
  },
  requestReview: async (sanctionId, message) => {
    const x = backend.sanctions.find((s) => s.id === sanctionId && s.user_id === uid() && isLive(s));
    if (!x) throw new AppError('There is nothing to review here.');
    const text = message.trim();
    if (text.length < 10) throw new AppError('Tell us why, in a few words (at least 10 characters).');
    if (backend.appeals.some((a) => a.sanction_id === x.id && a.status === 'open')) throw new AppError('You already asked for a review. We will answer here.');
    backend.appeals.push({ id: nextId('appeal'), sanction_id: x.id, user_id: uid(), message: text, status: 'open', created_at: NOW(), decided_at: null, decision_note: '' });
  },
});

/** Each customer counts once with their newest review; if the team hid that one, the customer does not count. */
const countedReviews = (storeId: string) => {
  const latest = new Map<string, (typeof backend.reviews)[number]>();
  [...backend.reviews]
    .filter((r) => r.store_id === storeId)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
    .forEach((r) => latest.set(r.customer_id, r));
  return [...latest.values()].filter((r) => !r.hidden_at);
};
const ratingOf = (storeId: string) => {
  const all = countedReviews(storeId).map((r) => r.rating);
  return { avg: all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) / 100 : 0, count: all.length };
};
const refreshRating = (storeId: string) => {
  const store = backend.stores.find((s) => s.id === storeId);
  if (!store) return;
  const r = ratingOf(storeId);
  store.rating_avg = r.avg;
  store.rating_count = r.count;
};

export const reviewsApi: typeof ReviewsReal = guard({
  submitReview: async (orderId, rating, comment = '') => {
    const o = backend.orders.find((x) => x.id === orderId);
    if (!o || o.customer_id !== uid()) throw new AppError('You can only rate a business you ordered from.');
    guardWrite();
    if (o.status === 'cancelled' || !(o.status === 'complete' || o.in_shop)) throw new AppError('You can rate this business once your order is complete.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new AppError('Choose from 1 to 5 stars.');
    if (comment.trim().length > 500) throw new AppError('Keep your comment under 500 characters.');
    const now = NOW();
    let r = backend.reviews.find((x) => x.order_id === orderId);
    if (r?.hidden_at) throw new AppError('The AXON team removed this review, so it cannot be changed.');
    if (r) Object.assign(r, { rating, comment: comment.trim(), updated_at: now });
    else {
      r = { id: nextId('rev'), store_id: o.store_id, customer_id: uid(), order_id: orderId, rating, comment: comment.trim(), created_at: now, updated_at: now };
      backend.reviews.push(r);
    }
    refreshRating(o.store_id);
    const s = ratingOf(o.store_id);
    return { id: r.id, rating_avg: s.avg, rating_count: s.count };
  },
  skipReview: async (orderId) => {
    guardWrite();
    if (backend.orders.some((o) => o.id === orderId && o.customer_id === uid())) backend.skippedReviews.push(orderId);
  },
  reviewableOrders: async (): Promise<ReviewableOrder[]> =>
    backend.orders
      .filter((o) => o.customer_id === uid() && o.status === 'complete' && !backend.skippedReviews.includes(o.id) && !backend.reviews.some((r) => r.order_id === o.id))
      .slice(-5)
      .reverse()
      .map((o) => {
        const s = need(backend.stores.find((x) => x.id === o.store_id), 'Store not found');
        return { order_id: o.id, order_code: o.code, store_id: s.id, store_name: s.name, store_logo_url: s.logo_url ?? null, store_verified: !!s.verified };
      }),
  myReviews: async (): Promise<MyReview[]> =>
    backend.reviews.filter((r) => r.customer_id === uid()).map((r) => ({ order_id: r.order_id, store_id: r.store_id, rating: r.rating, comment: r.comment, created_at: r.created_at, hidden: !!r.hidden_at })),
  storeReviews: async (storeId, before, limit = 30): Promise<StoreReviews> => {
    const s = need(backend.stores.find((x) => x.id === storeId), 'Store not found');
    if (s.owner_id !== uid() && !ownerVisible(s.owner_id)) throw new AppError('Store not found');
    const everyone = countedReviews(storeId).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const list = everyone.filter((r) => !before || r.created_at < before).slice(0, limit);
    const stars = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 } as StoreReviews['stars'];
    everyone.forEach((r) => (stars[String(r.rating) as keyof typeof stars] += 1));
    const sum = ratingOf(storeId);
    return {
      rating_avg: sum.avg,
      rating_count: sum.count,
      stars,
      reviews: list.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        created_at: r.created_at,
        name: (backend.profiles.find((p) => p.id === r.customer_id)?.full_name ?? '').split(' ')[0] || 'A customer',
      })),
    };
  },
});

export const oauthApi: typeof OAuthReal = {
  PROVIDER_LABEL: { tribridge: 'TriBridge' },
  signInWithProvider: async (provider) => {
    if (backend.offline) throw netError();
    if (backend.social.error) throw new AppError(backend.social.error);
    const person = backend.social.people[provider];
    if (!person) return false; // the person closed the sign-in page
    let acc = backend.accounts.find((a) => a.email === person.email);
    if (!acc) {
      // like the database trigger: a brand-new person starts as a customer
      const id = nextId('social');
      acc = { id, email: person.email, password: '', provider };
      backend.accounts.push(acc);
      backend.profiles.push({
        id,
        role: 'customer',
        full_name: person.name,
        phone: '',
        email: person.email,
        date_format: 'DD/MM/YYYY',
        consent_at: null,
        consent_contact: false,
      });
    }
    backend.session = { user: { id: acc.id, email: acc.email } };
    emitAuth('SIGNED_IN');
    return true;
  },
};
