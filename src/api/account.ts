import { IMAGE_BUCKET, VERIFY_BUCKET, WALKIN_FUNCTION } from '../config';
import {
  AppError,
  EmailNotConfirmed,
  ReauthNeeded,
  check,
  friendly,
  isEmailNotConfirmed,
  isReauthNeeded,
} from '../lib/errors';
import { callFunction, callVerifyFunction } from '../lib/edge';
import { supabase } from '../lib/supabase';
import type { Feedback, FeedbackPriority, FeedbackType, Profile, Role } from '../types';

export async function signUp(input: {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  role: Role;
}): Promise<{ needsConfirmation: boolean }> {
  const { data, error } = await supabase.auth.signUp({
    email: input.email.trim().toLowerCase(),
    password: input.password,
    options: {
      data: { axon_role: input.role, full_name: input.fullName.trim(), phone: input.phone.trim() },
    },
  });
  if (error) throw new AppError(friendly(error));
  // When email confirmation is on, an existing email comes back with no identities.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new AppError('An account with this email already exists. Try logging in instead.');
  }
  return { needsConfirmation: !data.session };
}

export async function passwordLogin(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) {
    if (isEmailNotConfirmed(error)) throw new EmailNotConfirmed(friendly(error));
    throw new AppError(friendly(error));
  }
}

/**
 * Signs a customer in while they are standing in a shop: a name, a phone number and a password.
 * The phone number is who they are, so the same number always reaches the same account. The server
 * answers with a one-time key and this turns it into a normal login on this phone.
 */
export async function enterShop(input: {
  name: string;
  phone: string;
  password: string;
  /** chosen after the shop gave a temporary password */
  newPassword?: string;
}): Promise<{ isNew: boolean; name: string; code: string; mustChange?: boolean }> {
  const out = await callFunction<{
    token_hash?: string;
    is_new?: boolean;
    name: string;
    customer_code?: string;
    must_change?: boolean;
  }>(WALKIN_FUNCTION, {
    action: 'enter',
    name: input.name,
    phone: input.phone,
    password: input.password,
    ...(input.newPassword ? { new_password: input.newPassword } : {}),
  });
  // a temporary password was typed: the customer has to choose their own before anything opens
  if (out.must_change || !out.token_hash) return { isNew: false, name: out.name, code: '', mustChange: true };
  const { error } = await supabase.auth.verifyOtp({ token_hash: out.token_hash, type: 'magiclink' });
  if (error) throw new AppError(friendly(error));
  return { isNew: out.is_new === true, name: out.name, code: out.customer_code ?? '' };
}

// ---- confirm a new account with a code sent by email ----------------------------------------
//
// The app never asks anyone to open an email link: a link opens in the browser, not in the app,
// and mail scanners can use it up before the person does. The confirmation email carries a short
// code ({{ .Token }} in supabase/emails) that is typed into the app instead.

/** Sends the sign-up confirmation code again (Supabase allows one email a minute). */
export async function resendSignupCode(email: string): Promise<void> {
  const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim().toLowerCase() });
  if (error) throw new AppError(friendly(error));
}

/** Checks the code from the confirmation email. On success Supabase starts the login by itself. */
export async function confirmSignupCode(email: string, code: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: code.replace(/\s+/g, ''),
    type: 'signup',
  });
  if (error) throw new AppError(friendly(error));
}

/** Only name, phone and date format can be changed; role and email are locked by the database. */
export async function updateProfile(
  userId: string,
  patch: Partial<Pick<Profile, 'full_name' | 'phone' | 'date_format'>>,
): Promise<void> {
  const res = await supabase.from('axon_profiles').update(patch).eq('id', userId);
  check({ data: true, error: res.error });
}

/**
 * Sets a new password. When Supabase has "Secure password change" on and the login is older than a
 * day it refuses with ReauthNeeded; the screen then calls requestReauthCode and tries again with
 * the code from that email.
 */
export async function changePassword(newPassword: string, code?: string): Promise<void> {
  const { error } = await supabase.auth.updateUser(
    code ? { password: newPassword, nonce: code.replace(/\s+/g, '') } : { password: newPassword },
  );
  if (error) {
    if (!code && isReauthNeeded(error)) {
      throw new ReauthNeeded('For your safety we emailed you a code. Enter it below to confirm it is you.');
    }
    throw new AppError(friendly(error));
  }
}

/** Emails the code that confirms a sensitive change such as a new password. */
export async function requestReauthCode(): Promise<void> {
  const { error } = await supabase.auth.reauthenticate();
  if (error) throw new AppError(friendly(error));
}

// ---- forgotten password (code sent by email) --------------------------

/**
 * Sends a short code to the email. The answer is the same whether or not the email has an
 * account, so the screen never reveals who is registered.
 */
export async function requestResetCode(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase());
  if (error) throw new AppError(friendly(error));
}

/**
 * Checks the code from the email, sets the new password, then signs the person out on every
 * device so they log in again with the new one.
 */
export async function resetWithCode(email: string, code: string, newPassword: string): Promise<void> {
  const verified = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: code.replace(/\s+/g, ''),
    type: 'recovery',
  });
  if (verified.error) throw new AppError(friendly(verified.error));
  const updated = await supabase.auth.updateUser({ password: newPassword });
  if (updated.error) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    throw new AppError(friendly(updated.error));
  }
  // Sign out on every device. If that cannot be reached, at least end it on this phone.
  const out = await supabase.auth.signOut().catch((e) => ({ error: e }));
  if (out.error) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
}

// ---- feedback ---------------------------------------------------------

export async function submitFeedback(input: {
  type: FeedbackType;
  priority: FeedbackPriority;
  message: string;
  includeContact: boolean;
  storeId?: string | null;
}): Promise<void> {
  const res = await supabase.rpc('axon_submit_feedback', {
    p_type: input.type,
    p_priority: input.priority,
    p_message: input.message.trim(),
    p_include_contact: input.includeContact,
    p_store: input.storeId ?? null,
  });
  check(res);
}

export async function myFeedback(): Promise<Feedback[]> {
  const res = await supabase
    .from('axon_feedback')
    .select('id,type,priority,message,status,role,store_name,created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  return (check(res) ?? []) as Feedback[];
}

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

// ---- sign in with TriBridge ------------------------------------------------------------

/**
 * A person who just arrived through TriBridge has no role yet. Picks "owner" or "customer"
 * for them, only while the account is brand new. Returns false when the server says no.
 */
export async function claimRole(role: Role): Promise<boolean> {
  const res = await supabase.rpc('axon_claim_role', { p_role: role });
  const out = check(res) as { ok: boolean } | null;
  return !!out?.ok;
}

// ---- delete account ---------------------------------------------------

/** Removes the pictures of every store the owner has, then the account itself. */
export async function deleteMyAccount(storeIds: string[]): Promise<void> {
  for (const id of storeIds) {
    try {
      const listed = await supabase.storage.from(IMAGE_BUCKET).list(id, { limit: 1000 });
      const files = (listed.data ?? []).map((f) => `${id}/${f.name}`);
      if (files.length) await supabase.storage.from(IMAGE_BUCKET).remove(files);
    } catch {
      // continue: an orphaned picture is harmless
    }
    try {
      const uid = (await supabase.auth.getSession()).data.session?.user.id;
      if (uid) {
        const listed = await supabase.storage.from(VERIFY_BUCKET).list(`${uid}/${id}`, { limit: 100 });
        const files = (listed.data ?? []).map((f) => `${uid}/${id}/${f.name}`);
        if (files.length) await supabase.storage.from(VERIFY_BUCKET).remove(files);
      }
    } catch {
      // continue: private files are removed by the team after a decision anyway
    }
  }
  const res = await supabase.rpc('axon_delete_account');
  check(res);
}
