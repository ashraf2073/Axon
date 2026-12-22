import { VERIFY_FUNCTION } from '../config';
import { AppError, friendly } from './errors';
import { supabase } from './supabase';

/**
 * Calls the AXON email function. It answers with { ok: true, ... } or { ok: false, error }.
 * The function does its own checks (the owner's login, or the admin passcode).
 */
export async function callVerifyFunction<T = Record<string, never>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(VERIFY_FUNCTION, { body });
  if (error) {
    let message = friendly(error);
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx ? ((await ctx.json()) as { error?: string }) : null;
      if (j?.error) message = j.error;
    } catch {
      // keep the general message
    }
    throw new AppError(message);
  }
  const out = data as ({ ok?: boolean; error?: string } & T) | null;
  if (!out || out.ok === false) throw new AppError(out?.error ?? 'The request failed. Please try again.');
  return out;
}
