/**
 * An in-memory stand-in for the Supabase backend, used only by tests.
 * It follows the same rules as supabase/schema.sql (stock held when ordered,
 * revenue created when an order is completed, and so on) so the screens can be
 * exercised end to end without a network.
 */
import type { Expense, Feedback, Order, Product, Profile, Sale, Store } from '../src/types';

export interface FakeSession {
  user: { id: string; email: string };
}

interface Account {
  id: string;
  email: string;
  password: string;
  /** set when the account was created by signing in with TriBridge or Google */
  provider?: 'tribridge';
}

export interface FakeVerification {
  id: string;
  store_id: string;
  owner_id: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  doc_type: string;
  note: string;
  photo_paths: string[];
  doc_paths: string[];
  submitted_at: string;
  decided_at: string | null;
  decision_note: string;
  emailed_submitted_at: string | null;
  emailed_decided_at: string | null;
}

export interface FakeConversation {
  id: string;
  store_id: string;
  customer_id: string;
  /** the highest message number each side has read */
  customer_read: number;
  store_read: number;
}

export interface FakeMessage {
  id: string;
  /** running number: messages are ordered and "read up to" by it */
  n: number;
  conversation_id: string;
  sender_id: string | null;
  sender_role: 'customer' | 'owner' | 'system';
  kind: 'text' | 'payment' | 'order' | 'system';
  body: string;
  order_id: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface FakeChatReport {
  id: string;
  conversation_id: string;
  reporter_id: string;
  reporter_role: 'customer' | 'owner';
  message_id: string | null;
  reason: string;
  status: 'open' | 'authorized' | 'dismissed' | 'closed';
  created_at: string;
  decided_at: string | null;
  decision_note: string;
}

export interface FakeSanction {
  id: string;
  user_id: string | null;
  kind: 'restrict' | 'suspend' | 'ban';
  reason: string;
  email_key: string;
  phone_key: string;
  created_at: string;
  ends_at: string | null;
  evade_until: string | null;
  lifted_at: string | null;
  lifted_note: string;
  evasion_of: string | null;
}

export interface FakeAppeal {
  id: string;
  sanction_id: string;
  user_id: string | null;
  message: string;
  status: 'open' | 'granted' | 'denied';
  created_at: string;
  decided_at: string | null;
  decision_note: string;
}

export interface FakeReview {
  id: string;
  store_id: string;
  customer_id: string;
  order_id: string;
  rating: number;
  comment: string;
  created_at: string;
  updated_at: string;
  hidden_at?: string | null;
  hidden_reason?: string;
}

export interface FakeEmail {
  kind: 'submitted' | 'decided' | 'imposed' | 'lifted' | 'denied';
  to: string;
  id: string;
}

export interface FakeFix {
  lat: number;
  lng: number;
  accuracy: number | null;
  label: string;
}

export const backend = {
  session: null as FakeSession | null,
  listeners: new Set<(event: string, s: FakeSession | null) => void>(),
  accounts: [] as Account[],
  /** people who joined in a shop: phone number (digits) to their account and password */
  walkins: {} as Record<string, { id: string; password: string; failed: number; lockedUntil: number; mustChange?: boolean; resetAt?: number }>,
  /** every temporary password a shop gave */
  walkinResets: [] as { user_id: string; store_id: string; owner_id: string; at: number }[],
  /** the in-shop sign-in helper is down */
  walkinDown: false,
  profiles: [] as Profile[],
  stores: [] as Store[],
  products: [] as Product[],
  sales: [] as Sale[],
  expenses: [] as Expense[],
  orders: [] as Order[],
  wishlist: [] as { user: string; product: string }[],
  feedback: [] as (Feedback & { user_id: string })[],
  verifications: [] as FakeVerification[],
  /** emails the pretend email function "sent" */
  emails: [] as FakeEmail[],
  /** the email function is down: requests still save, emails do not go out */
  emailsBroken: false,
  /** the phone's location: what it allows, and where it is */
  location: { access: 'ask' as 'granted' | 'ask' | 'blocked', fix: null as FakeFix | null, settingsOpened: 0 },
  /** sign in with TriBridge: who would sign in */
  social: {
    people: { tribridge: null } as Record<'tribridge', { email: string; name: string } | null>,
    error: '' as string,
  },
  /** chat: one conversation for each customer and business, its messages, reports and the admin's reads */
  conversations: [] as FakeConversation[],
  messages: [] as FakeMessage[],
  chatReports: [] as FakeChatReport[],
  chatAudit: [] as { report_id: string; action: string; detail: string; at: string }[],
  /** phones told about new messages, and the messages the push helper was asked about */
  pushTokens: [] as { token: string; user_id: string }[],
  pushed: [] as string[],
  /** actions against accounts, requests for a review, and the stars customers gave */
  sanctions: [] as FakeSanction[],
  appeals: [] as FakeAppeal[],
  reviews: [] as FakeReview[],
  /** orders the customer said "not now" to when asked to rate */
  skippedReviews: [] as string[],
  adminCode: 'test-passcode-1234',
  seq: 0,
  /** codes the pretend email service "sent", by email address */
  resetCodes: {} as Record<string, string>,
  /** new accounts must confirm their email with a code before they can log in */
  requireConfirm: false,
  /** emails that signed up but never confirmed */
  unconfirmed: [] as string[],
  /** sign-up confirmation codes the pretend email service "sent", by email address */
  emailCodes: {} as Record<string, string>,
  /** changing the password needs a code from the email first (Supabase "Secure password change") */
  requireReauth: false,
  /** the code the pretend email service sent for that, once asked for */
  reauthCode: '',
  /** how the last sign-out was asked for: this phone only, or every device */
  lastSignOutScope: '' as string,
  /** every request fails like a dead connection */
  offline: false,
  /** the saved login has run out, so it can only be renewed with a connection */
  tokenExpired: false,
  /** the next sale or expense is applied by the cloud but its reply never arrives */
  loseNextReply: false,
  /** sales and expenses already counted, by "store|client id" */
  counted: new Map<string, unknown>(),
};

export function nextId(prefix: string): string {
  backend.seq += 1;
  return `${prefix}-${backend.seq}`;
}

export function emitAuth(event: 'SIGNED_IN' | 'SIGNED_OUT' | 'INITIAL_SESSION') {
  backend.listeners.forEach((cb) => cb(event, backend.session));
}

export function resetBackend() {
  backend.session = null;
  backend.listeners.clear();
  backend.accounts = [];
  backend.profiles = [];
  backend.stores = [];
  backend.products = [];
  backend.sales = [];
  backend.expenses = [];
  backend.orders = [];
  backend.wishlist = [];
  backend.feedback = [];
  backend.verifications = [];
  backend.emails = [];
  backend.emailsBroken = false;
  backend.location = { access: 'ask', fix: null, settingsOpened: 0 };
  backend.social = { people: { tribridge: null }, error: '' };
  backend.conversations = [];
  backend.messages = [];
  backend.chatReports = [];
  backend.chatAudit = [];
  backend.pushTokens = [];
  backend.pushed = [];
  backend.sanctions = [];
  backend.appeals = [];
  backend.reviews = [];
  backend.skippedReviews = [];
  backend.adminCode = 'test-passcode-1234';
  backend.seq = 0;
  backend.walkins = {};
  backend.walkinResets = [];
  backend.walkinDown = false;
  backend.resetCodes = {};
  backend.requireConfirm = false;
  backend.unconfirmed = [];
  backend.emailCodes = {};
  backend.requireReauth = false;
  backend.reauthCode = '';
  backend.lastSignOutScope = '';
  backend.offline = false;
  backend.tokenExpired = false;
  backend.loseNextReply = false;
  backend.counted = new Map();
}

const NOW = () => new Date().toISOString();

export function addAccount(opts: {
  role: 'owner' | 'customer';
  name: string;
  email: string;
  password?: string;
}): Profile {
  const id = nextId(opts.role);
  const password = opts.password ?? 'secret-pass-1';
  backend.accounts.push({ id, email: opts.email, password });
  const profile: Profile = {
    id,
    role: opts.role,
    full_name: opts.name,
    phone: '0712345678',
    email: opts.email,
    date_format: 'DD/MM/YYYY',
    consent_at: null,
    consent_contact: false,
    customer_code: opts.role === 'customer' ? `C-${String(backend.profiles.length + 1).padStart(6, '0')}` : undefined,
    walkin: false,
  };
  backend.profiles.push(profile);
  return profile;
}

export function addStore(ownerId: string, over: Partial<Store> = {}): Store {
  const s: Store = {
    id: nextId('store'),
    owner_id: ownerId,
    code: 'FARM2345',
    name: 'Mama Njeri Farm',
    kind: 'farm',
    description: 'Fresh milk, eggs and livestock from our farm.',
    location: 'Nakuru',
    phone: '0722000111',
    currency: 'KES',
    payment_info: 'M-Pesa Till 123456',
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
    rating_avg: 0,
    rating_count: 0,
    created_at: NOW(),
    ...over,
  };
  backend.stores.push(s);
  return s;
}

export function addProduct(storeId: string, over: Partial<Product> = {}): Product {
  const p: Product = {
    id: nextId('prod'),
    store_id: storeId,
    name: 'Fresh milk',
    category: 'Dairy',
    kind: 'farm',
    description: 'Fresh cow milk, delivered cold.',
    unit: 'litre',
    price: 130,
    cost: 90,
    stock: 40,
    track_stock: true,
    low_alert: 10,
    image_url: null,
    active: true,
    created_at: NOW(),
    ...over,
  };
  backend.products.push(p);
  return p;
}

/** One owner with a farm, one customer, three items. */
export function seedWorld() {
  resetBackend();
  const owner = addAccount({ role: 'owner', name: 'Amina Owner', email: 'owner@axon.test' });
  const customer = addAccount({ role: 'customer', name: 'Brian Buyer', email: 'cust@axon.test' });
  const store = addStore(owner.id);
  const milk = addProduct(store.id);
  const eggs = addProduct(store.id, { name: 'Eggs tray', category: 'Eggs', unit: 'tray', price: 450, stock: 5, low_alert: 5, kind: 'farm' });
  const cow = addProduct(store.id, { name: 'Friesian cow A', category: 'Cattle', kind: 'animal', unit: 'head', price: 85000, stock: 1, low_alert: 0 });
  addProduct(store.id, { name: 'Hidden item', active: false });
  return { owner, customer, store, milk, eggs, cow };
}
