/** The admin's calls, for checking the database rules. The app itself has none of these. */
import { callVerifyFunction } from '../../src/lib/edge';
import { AppError, check } from '../../src/lib/errors';
import { supabase } from '../../src/lib/supabase';

// ---- admin ------------------------------------------------------------

export type AdminAction =
  | 'login'
  | 'stats'
  | 'list_feedback'
  | 'set_status'
  | 'delete_feedback'
  | 'change_code'
  | 'list_verifications'
  | 'decide_verification'
  | 'list_chat_reports'
  | 'decide_chat_report'
  | 'read_chat'
  | 'close_chat_report'
  | 'chat_audit'
  | 'find_accounts'
  | 'list_sanctions'
  | 'list_appeals'
  | 'sanction'
  | 'lift_sanction'
  | 'decide_appeal'
  | 'list_reviews'
  | 'hide_review'
  | 'show_review';

/** Actions that live in axon_admin_verify rather than axon_admin. */
const VERIFY_ACTIONS: AdminAction[] = ['list_verifications', 'decide_verification'];
/** Actions that live in axon_admin_chat: reports about chats, and reading a chat once a report is authorized. */
const CHAT_ACTIONS: AdminAction[] = ['list_chat_reports', 'decide_chat_report', 'read_chat', 'close_chat_report', 'chat_audit'];

/** Actions that live in axon_admin_moderate: ban, suspend, restrict, and the review requests. */
const MODERATE_ACTIONS: AdminAction[] = ['find_accounts', 'list_sanctions', 'list_appeals', 'sanction', 'lift_sanction', 'decide_appeal'];

/** Actions that live in axon_admin_reviews: finding reviews, hiding one, showing it again. */
const REVIEW_ACTIONS: AdminAction[] = ['list_reviews', 'hide_review', 'show_review'];

const ADMIN_ERRORS: Record<string, string> = {
  bad_code: 'Wrong passcode.',
  locked: 'Too many wrong attempts. Try again in 15 minutes.',
  weak_code: 'The new passcode must be 8 to 64 characters.',
  not_found: 'That item no longer exists.',
  bad_request: 'The request was not valid.',
  expired: 'This request is older than 30 days, so it counts as declined. The owner can apply again.',
  already_decided: 'This request was already decided.',
  not_authorized: 'A chat can only be read after its report is authorized.',
  already_sanctioned: 'This account already has an equal or stronger action. Lift it first, or choose a stronger one.',
  no_account: 'That account no longer exists.',
  reason_needed: 'Write the reason, at least 5 characters. The person will read it.',
  days_needed: 'Choose how many days the suspension lasts.',
  unknown_action: 'The app and the database are out of sync. Run supabase/schema.sql again.',
};

/** Every admin call is checked again on the server using the passcode. */
export async function adminCall<T = unknown>(
  code: string,
  action: AdminAction,
  args: Record<string, unknown> = {},
): Promise<T> {
  const fn = CHAT_ACTIONS.includes(action)
    ? 'axon_admin_chat'
    : MODERATE_ACTIONS.includes(action)
      ? 'axon_admin_moderate'
      : REVIEW_ACTIONS.includes(action)
        ? 'axon_admin_reviews'
        : VERIFY_ACTIONS.includes(action)
          ? 'axon_admin_verify'
          : 'axon_admin';
  const res = await supabase.rpc(fn, {
    p_code: code,
    p_action: action,
    p_args: args,
  });
  const out = check(res) as { ok: boolean; error?: string; data?: T } | null;
  if (!out || !out.ok) {
    throw new AppError(ADMIN_ERRORS[out?.error ?? ''] ?? 'The admin request failed.');
  }
  return out.data as T;
}

/** Short-lived links to the photos and papers of one request (the files are private). */
export async function adminVerificationFiles(
  code: string,
  id: string,
): Promise<{ photos: { path: string; url: string }[]; docs: { path: string; url: string }[] }> {
  return callVerifyFunction({ action: 'files', code, id });
}

/** Emails the owner the decision. `force` sends it again after an earlier try failed. */
export async function adminSendDecisionEmail(code: string, id: string, force = false): Promise<void> {
  await callVerifyFunction({ action: 'decided', code, id, force });
}
