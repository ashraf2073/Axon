import { VERIFY_FUNCTION } from '../config';
import { AppError, friendly } from './errors';
import { supabase } from './supabase';

export const FUNCTION_MISSING =
  'The verification helper is not switched on yet. The Axon admin needs to run "Deploy verify function" in GitHub, Actions.';

type ErrorBody = { error?: string; message?: string; code?: string };

/** The plain-words reason behind a failed call to the email function. */
async function reasonFor(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.status === 'number') {
    // a function that was never deployed is answered by Supabase itself with 404 and no "error" field
    let body: ErrorBody | null = null;
    try {
      body = (await ctx.json()) as ErrorBody | null;
    } catch {
      // not JSON
    }
    if (body?.error) return body.error;
    if (ctx.status === 404 || body?.code === 'NOT_FOUND') return FUNCTION_MISSING;
    if (ctx.status === 401 || ctx.status === 403) return 'Supabase refused the call. Check that the function was deployed without the login check (--no-verify-jwt).';
    if (ctx.status >= 500) return 'The verification helper hit a problem. Please try again in a moment.';
  }
  const name = (error as { name?: string }).name;
  if (name === 'FunctionsFetchError' || name === 'FunctionsRelayError') {
    return 'Could not reach the server. Check your internet connection and try again.';
  }
  return friendly(error);
}

/**
 * Calls the AXON email function. It answers with { ok: true, ... } or { ok: false, error }.
 * The function does its own checks (the owner's login, or the admin passcode).
 */
export async function callVerifyFunction<T = Record<string, never>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(VERIFY_FUNCTION, { body });
  if (error) throw new AppError(await reasonFor(error));
  const out = data as ({ ok?: boolean; error?: string } & T) | null;
  if (!out || out.ok === false) throw new AppError(out?.error ?? 'The request failed. Please try again.');
  return out;
}
