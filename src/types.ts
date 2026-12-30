export type Role = 'owner' | 'customer';
export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
export type Currency = 'KES' | 'USD' | 'EUR' | 'GBP' | 'TZS' | 'UGX' | 'NGN';
export type StoreKind = 'shop' | 'farm' | 'company' | 'supermarket' | 'service' | 'other';
export type ProductKind = 'good' | 'farm' | 'animal' | 'service';
export type PayMethod = 'mpesa' | 'cash' | 'bank' | 'card' | 'airtel';
/** How a business gets orders to people far away. */
export type DeliveryMode = 'none' | 'free' | 'paid' | 'arrange';
export type Fulfilment = 'pickup' | 'delivery';
export type OrderStatus = 'placed' | 'processing' | 'complete' | 'cancelled';
export type FeedbackType = 'feature' | 'bug' | 'improvement' | 'praise' | 'other';
export type FeedbackPriority = 'low' | 'medium' | 'high';
export type FeedbackStatus = 'new' | 'reviewing' | 'planned' | 'done' | 'dismissed';

export interface Profile {
  id: string;
  role: Role;
  full_name: string;
  phone: string;
  email: string;
  date_format: DateFormat;
  consent_at: string | null;
  consent_contact: boolean;
  /** the short ID every customer has, such as C-7K2M9Q */
  customer_code?: string;
  /** true for people who joined while standing in a shop */
  walkin?: boolean;
}

export interface Store {
  id: string;
  owner_id: string;
  code: string;
  name: string;
  kind: StoreKind;
  description: string;
  location: string;
  phone: string;
  currency: Currency;
  payment_info: string;
  logo_url: string | null;
  /** where the business is, set by the owner's phone (null until they allow location) */
  lat: number | null;
  lng: number | null;
  located_at: string | null;
  /** the free verified tick, given by the AXON team */
  verified: boolean;
  verified_at: string | null;
  /** how orders reach people who are far away, set by the owner */
  delivery_mode: DeliveryMode;
  delivery_fee: number;
  delivery_free_over: number;
  delivery_note: string;
  delivery_pay: DeliveryPay;
  /** how many days after receiving an order a customer may return it (0: no returns) */
  return_days: number;
  return_note: string;
  /** the stars customers gave: the average (0 when nobody has rated yet) and how many customers rated */
  rating_avg: number;
  rating_count: number;
  created_at: string;
}

/** One line of the "which shop are you in?" list (shown before anyone has signed in). */
export interface ShopChoice {
  id: string;
  name: string;
  kind: StoreKind;
  code: string;
  location: string;
  logo_url: string | null;
  verified: boolean;
  rating_avg?: number;
  rating_count?: number;
  distance_km: number | null;
}

/** A business found by "near me", with how far it is and which of its items matched the search. */
export interface NearbyStore extends Store {
  distance_km: number;
  item_count: number;
  matches: string[];
}

export type VerificationStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type VerificationDocType = 'business_certificate' | 'business_permit' | 'national_id' | 'passport' | 'other_proof';

/** Where a business stands with the verified tick, as reported by the server. */
export interface VerificationState {
  verified: boolean;
  verified_at: string | null;
  can_apply: boolean;
  next_try_at: string | null;
  /** the server's clock, so the days left do not depend on the phone's clock */
  server_now: string;
  request: {
    id: string;
    status: VerificationStatus;
    submitted_at: string;
    decided_at: string | null;
    decision_note: string;
    submitted_email_sent: boolean;
    files_removed: boolean;
  } | null;
}

export interface Product {
  id: string;
  store_id: string;
  name: string;
  category: string;
  kind: ProductKind;
  description: string;
  unit: string;
  price: number;
  cost: number;
  stock: number;
  track_stock: boolean;
  low_alert: number;
  image_url: string | null;
  active: boolean;
  created_at: string;
  /** what the scanner reads on the item; unique inside one business */
  barcode?: string | null;
}

/** How an item looks to a customer: never the stock, the cost or the low-stock threshold. */
export type StockState = 'available' | 'low' | 'out';
export type ShopProduct = Omit<Product, 'cost' | 'stock' | 'low_alert' | 'track_stock' | 'barcode'> & { stock_state: StockState };

export interface Sale {
  id: string;
  store_id: string;
  product_id: string | null;
  order_id: string | null;
  product_name: string;
  unit: string;
  txn_id: string;
  qty: number;
  unit_price: number;
  total: number;
  customer: string;
  note: string;
  sold_at: string;
  /** true for a sale saved on this phone that has not reached the cloud yet */
  pending?: boolean;
}

export interface Expense {
  id: string;
  store_id: string;
  category: string;
  description: string;
  payee: string;
  amount: number;
  spent_on: string;
  created_at: string;
  /** true for an expense saved on this phone that has not reached the cloud yet */
  pending?: boolean;
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  name: string;
  unit: string;
  image_url: string | null;
  price: number;
  qty: number;
}

/** when a shop wants deliveries paid */
export type DeliveryPay = 'before' | 'on_delivery' | 'either';

export interface Order {
  id: string;
  code: string;
  store_id: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  pay_method: PayMethod;
  notes: string;
  total: number;
  currency: Currency;
  status: OrderStatus;
  /** the store approves the payment by hand; AXON never handles the money */
  payment_status: 'awaiting' | 'approved';
  payment_approved_at: string | null;
  fulfilment: Fulfilment;
  delivery_address: string;
  delivery_fee: number;
  /** the customer's own short ID, so the shop can tell two people with one name apart */
  customer_code: string;
  /** true when the customer ordered while standing in the shop */
  in_shop: boolean;
  created_at: string;
  updated_at: string;
  /** how far the shop has got with it */
  stage: OrderStage;
  /** the transaction code the customer typed from their payment message */
  pay_ref: string;
  /** the amount and name the customer says they paid with */
  pay_amount: number | null;
  pay_name: string;
  /** why the shop could not confirm the last payment sent */
  pay_note: string;
  /** true when the shop asks for payment before this delivery leaves */
  pay_first: boolean;
  /** the shop's return days on the day of the purchase */
  return_days: number;
  items?: OrderItem[];
  store?: (Pick<Store, 'name' | 'phone' | 'payment_info' | 'currency' | 'logo_url' | 'verified'> & { return_note?: string }) | null;
  events?: OrderEvent[];
  returns?: OrderReturn[];
  /** only the buyer receives this */
  delivery?: { code: string } | { code: string }[] | null;
}

export type OrderStage = 'placed' | 'preparing' | 'ready' | 'out' | 'done';

export interface OrderEvent {
  id: number;
  step: string;
  note: string;
  at: string;
}

export interface OrderReturn {
  id: string;
  order_id: string;
  items: { item_id: string; name: string; qty: number; price: number }[];
  amount: number;
  reason: string;
  status: 'requested' | 'approved' | 'rejected' | 'refunded';
  answer: string;
  created_at: string;
}

export interface Feedback {
  id: string;
  type: FeedbackType;
  priority: FeedbackPriority;
  message: string;
  status: FeedbackStatus;
  role: string;
  store_name: string;
  contact_name?: string;
  contact_email?: string;
  created_at: string;
}

export interface MonthPoint {
  month: string;
  revenue: number;
  expenses: number;
}

export interface Analytics {
  revenue: number;
  expenses: number;
  units: number;
  sales_count: number;
  monthly: MonthPoint[];
  top_products: { name: string; units: number; revenue: number }[];
  expense_breakdown: { category: string; amount: number }[];
  low_stock: { id: string; name: string; stock: number; low_alert: number; unit: string }[];
  new_orders: number;
  open_orders: number;
  product_count: number;
}

export interface StoreWithCount extends Store {
  products?: { count: number }[];
}

// ---- chat -------------------------------------------------------------------------------

export type ChatSender = 'customer' | 'owner' | 'system';
export type ChatKind = 'text' | 'payment' | 'order' | 'system';

export interface ChatSummary {
  id: string;
  store_id: string;
  store_name: string;
  store_logo_url: string | null;
  store_verified: boolean;
  customer_id: string;
  customer_name: string;
  customer_code: string | null;
  last_at: string;
  last_body: string;
  last_sender: ChatSender | null;
  unread: number;
}

export interface ChatInfo {
  id: string;
  /** which side the signed-in person is on */
  role: 'customer' | 'owner';
  store_id: string;
  store_name: string;
  store_logo_url: string | null;
  store_verified: boolean;
  store_payment_info: string;
  store_phone: string;
  customer_name: string;
  customer_code: string | null;
}

export interface ChatMessage {
  id: string;
  sender_role: ChatSender;
  kind: ChatKind;
  /** null when the message was deleted */
  body: string | null;
  deleted: boolean;
  mine: boolean;
  order_id: string | null;
  order_code: string | null;
  created_at: string;
  /** how far one of my own messages has got; null for the other side's */
  status?: 'sent' | 'delivered' | 'seen' | null;
}

export interface ChatDetail {
  conversation: ChatInfo;
  messages: ChatMessage[];
  has_more: boolean;
  /** the team's answer to this person's own latest report on this chat */
  report?: { outcome: 'restrict' | 'suspend' | 'ban' | 'drop'; reply: string; decided_at: string } | null;
}

export type ChatReportStatus = 'open' | 'authorized' | 'dismissed' | 'closed';

export interface ChatAuditRow {
  action: 'report_filed' | 'authorized' | 'dismissed' | 'read' | 'closed';
  detail: string;
  at: string;
}

// ---- account actions (ban, suspend, restrict) and reviews -----------------------------

export type Standing = 'good' | 'restricted' | 'suspended' | 'banned';
export type SanctionKind = 'restrict' | 'suspend' | 'ban';

export interface AppealInfo {
  id: string;
  status: 'open' | 'granted' | 'denied';
  message: string;
  created_at: string;
  decided_at: string | null;
  decision_note: string;
}

/** One action against the signed-in person's account, as they see it. */
export interface MySanction {
  id: string;
  kind: SanctionKind;
  reason: string;
  created_at: string;
  /** when it ends by itself (null for a ban, or a restriction with no end date) */
  ends_at: string | null;
  /** it was made because a new account used the email or phone number of a banned or suspended one */
  evasion: boolean;
  appeal: AppealInfo | null;
  next_appeal_at: string | null;
  can_appeal: boolean;
}

export interface MyStanding {
  standing: Standing;
  sanctions: MySanction[];
}

export interface ReviewableOrder {
  order_id: string;
  order_code: string;
  store_id: string;
  store_name: string;
  store_logo_url: string | null;
  store_verified: boolean;
}

export interface MyReview {
  order_id: string;
  store_id: string;
  rating: number;
  comment: string;
  created_at: string;
  /** the AXON team removed it: it no longer counts and cannot be changed */
  hidden?: boolean;
}

export interface StoreReview {
  id: string;
  rating: number;
  comment: string;
  created_at: string;
  /** first name only */
  name: string;
}

export interface StoreReviews {
  rating_avg: number;
  rating_count: number;
  /** how many customers gave 1, 2, 3, 4 and 5 stars */
  stars: Record<'1' | '2' | '3' | '4' | '5', number>;
  reviews: StoreReview[];
}

// ---- receipts ----------------------------------------------------------------

export interface Receipt {
  code: string;
  issued_at: string;
  passed_at: string | null;
  store_id: string;
  store_name: string;
  store_phone: string;
  store_location: string;
  order_id: string | null;
  reference: string;
  customer_name: string;
  customer_code: string;
  pay_method: PayMethod | null;
  currency: Currency;
  total: number;
  delivery_fee: number;
  status: 'paid' | 'pending' | 'cancelled';
  paid_at: string | null;
  /** present once the shop has confirmed the money */
  pay_ref?: string;
  pay_name?: string;
  items: { name: string; unit: string; qty: number; price: number }[];
}

export type ReceiptCheck = { found: false } | { found: true; can_pass: boolean; receipt: Receipt };

export interface PassResult {
  status: 'passed' | 'already' | 'unpaid' | 'cancelled' | 'bad_pin' | 'locked' | 'no_pin' | 'not_found';
  passed_at?: string;
}

/** Everything the server holds about one person, for them to download. */
export type MyExport = Record<string, unknown> & { exported_at: string };
