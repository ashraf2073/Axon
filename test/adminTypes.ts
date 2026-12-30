/** What the admin's calls return. Used by the tests' pretend server and the database tests. */
import type { ChatKind, ChatReportStatus, ChatSender, Role, SanctionKind, Standing, StoreKind, VerificationDocType, VerificationStatus } from '../src/types';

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

export interface AdminAccount {
  id: string;
  role: Role;
  full_name: string;
  email: string;
  phone: string;
  customer_code: string | null;
  walkin: boolean;
  created_at: string;
  standing: Standing;
  stores: string[];
  actions: number;
}

export interface AdminSanction {
  id: string;
  kind: SanctionKind;
  reason: string;
  created_at: string;
  ends_at: string | null;
  lifted_at: string | null;
  lifted_note: string;
  evade_until: string | null;
  evasion: boolean;
  live: boolean;
  user_id: string | null;
  full_name: string;
  role: Role | null;
  email: string;
  phone: string;
  account_deleted: boolean;
  open_appeals: number;
}

export interface AdminAppeal {
  id: string;
  status: 'open' | 'granted' | 'denied';
  message: string;
  created_at: string;
  decided_at: string | null;
  decision_note: string;
  sanction_id: string;
  kind: SanctionKind;
  reason: string;
  sanction_at: string;
  ends_at: string | null;
  evasion: boolean;
  full_name: string;
  role: Role | null;
  email: string;
  phone: string;
}

/** One review as the admin sees it, with who wrote it. */
export interface AdminReview {
  id: string;
  rating: number;
  comment: string;
  created_at: string;
  store_id: string;
  store_name: string;
  reviewer: string;
  reviewer_email: string;
  hidden: boolean;
  hidden_reason: string;
}
