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

/** One request as the admin sees it. */
export interface AdminVerification {
  id: string;
  status: VerificationStatus;
  doc_type: VerificationDocType;
  note: string;
  photo_paths: string[];
  doc_paths: string[];
  submitted_at: string;
  decided_at: string | null;
  decision_note: string;
  emailed_submitted_at: string | null;
  emailed_decided_at: string | null;
  expires_at: string;
  store_id: string;
  store_name: string;
  store_kind: StoreKind;
  store_code: string;
  store_location: string;
  store_phone: string;
  lat: number | null;
  lng: number | null;
  owner_name: string;
  owner_email: string;
  owner_phone: string;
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
}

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
  items?: OrderItem[];
  store?: Pick<Store, 'name' | 'phone' | 'payment_info' | 'currency' | 'logo_url' | 'verified'> | null;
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
}

export interface ChatDetail {
  conversation: ChatInfo;
  messages: ChatMessage[];
  has_more: boolean;
}

export type ChatReportStatus = 'open' | 'authorized' | 'dismissed' | 'closed';

export interface AdminChatReport {
  id: string;
  status: ChatReportStatus;
  reason: string;
  reporter_role: 'customer' | 'owner';
  created_at: string;
  decided_at: string | null;
  decision_note: string;
  conversation_id: string;
  store_name: string;
  store_code: string;
  customer_name: string;
  customer_code: string | null;
  message_count: number;
}

export interface AdminChatRead {
  report: { id: string; reason: string; reporter_role: string; message_id: string | null; created_at: string };
  store_name: string;
  customer_name: string;
  customer_code: string | null;
  messages: {
    id: string;
    sender_role: ChatSender;
    kind: ChatKind;
    body: string;
    order_code: string | null;
    created_at: string;
    deleted_at: string | null;
  }[];
}

export interface ChatAuditRow {
  action: 'report_filed' | 'authorized' | 'dismissed' | 'read' | 'closed';
  detail: string;
  at: string;
}
