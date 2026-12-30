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
 * Starts one visit inside a shop with a name and an email. The server makes a temporary account and
 * answers with a one-time key, which becomes the signed-in session.
 */
export async function enterShop(input: { name: string; phone: string; email: string }): Promise<void> {
  const out = await callFunction<{ token_hash?: string }>(WALKIN_FUNCTION, { action: 'visit', name: input.name, phone: input.phone, email: input.email });
  if (!out.token_hash) throw new AppError('The shop could not be opened. Please try again.');
  check(await supabase.auth.verifyOtp({ token_hash: out.token_hash, type: 'magiclink' }));
}

/** Erases the visitor's account, name and email on the server. Does nothing for a real account. */
export async function leaveVisit(): Promise<void> {
  check(await supabase.rpc('axon_visit_leave'));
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
