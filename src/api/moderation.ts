import { callVerifyFunction } from '../lib/edge';
import { check, friendly } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { MyStanding } from '../types';

/** How the signed-in person's account stands: fine, restricted, suspended or banned, and why. */
export async function myStanding(): Promise<MyStanding> {
  const res = await supabase.rpc('axon_my_standing');
  const data = check(res) as MyStanding | null;
  return data && typeof data.standing === 'string' ? { standing: data.standing, sanctions: data.sanctions ?? [] } : { standing: 'good', sanctions: [] };
}

/** Asks the AXON team to look at an action again. */
export async function requestReview(sanctionId: string, message: string): Promise<void> {
  check(await supabase.rpc('axon_appeal_request', { p_sanction: sanctionId, p_message: message }));
}

export type ModerationMailEvent = { event: 'imposed' | 'lifted'; id: string } | { event: 'denied'; id: string };

/**
 * Asks the email helper to tell the person about what the admin just did (an action, lifting it, or a
 * refused review request). It never fails the admin's work: when the email cannot go, `problem` says why in
 * plain words, and the person still sees everything in the app.
 */
export async function emailAboutAction(code: string, ev: ModerationMailEvent): Promise<{ sent: boolean; problem: string | null }> {
  try {
    const out = await callVerifyFunction<{ sent?: boolean }>({ action: 'moderation', code, ...ev });
    return { sent: out.sent === true, problem: null };
  } catch (e) {
    return { sent: false, problem: friendly(e) };
  }
}
