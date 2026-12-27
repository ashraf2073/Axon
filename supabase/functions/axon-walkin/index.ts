// AXON in-shop sign-in. Runs on Supabase Edge Functions (Deno).
//
// A customer standing in a shop gives a name, a phone number and a password. The phone number is who
// they are, so the same number always reaches the same account, and two people can never end up
// sharing one by accident. This function:
//   - creates the account the first time a number is used (already confirmed, no email needed),
//   - checks the password the next time (five wrong tries lock that number for 15 minutes),
//   - answers with a one-time key that the app turns into a normal signed-in session.
//
// It needs the GMAIL_ADDRESS secret already used by the tick emails: the private sign-in address for
// each phone number is built from it (you+w254712345678@gmail.com) and never receives any mail.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are filled in by Supabase; the service
// key never leaves this function. Deploy with the "Deploy functions" workflow (without Supabase's own
// login check, because the person is not signed in yet).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { checkEntry, checkNewPassword, walkinEmail } from './walkin.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const MAILBOX = (Deno.env.get('WALKIN_EMAIL_BASE') ?? Deno.env.get('GMAIL_ADDRESS') ?? '').trim();

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

class Fail extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

function callerAddress(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

async function allowed(ip: string, kind: 'enter' | 'new'): Promise<boolean> {
  const { data, error } = await service.rpc('axon_walkin_hit', { p_ip: ip, p_kind: kind });
  if (error) throw new Error(error.message);
  return data === true;
}

/** A one-time key for this person. The app swaps it for a signed-in session (verifyOtp). */
async function keyFor(email: string): Promise<string> {
  const { data, error } = await service.auth.admin.generateLink({ type: 'magiclink', email });
  const token = data?.properties?.hashed_token;
  if (error || !token) throw new Error(error?.message ?? 'No key was made');
  return token;
}

async function profileOf(userId: string): Promise<{ name: string; code: string; email: string }> {
  const { data } = await service.from('axon_profiles').select('full_name, customer_code, email').eq('id', userId).maybeSingle();
  return { name: data?.full_name ?? '', code: data?.customer_code ?? '', email: data?.email ?? '' };
}

async function enter(req: Request, body: Record<string, unknown>): Promise<Response> {
  if (!MAILBOX) throw new Fail(503, 'In-shop sign-in is not set up yet. The Axon admin needs to add the GMAIL_ADDRESS secret.');
  const checked = checkEntry(body);
  if (!checked.ok) throw new Fail(400, checked.error);
  const { phone, name, password } = checked.entry;
  const ip = callerAddress(req);
  if (!(await allowed(ip, 'enter'))) throw new Fail(429, 'Too many tries from this connection. Please wait a little and try again.');

  const { data: check, error: checkError } = await service.rpc('axon_walkin_check', { p_phone: phone, p_pin: password });
  if (checkError) throw new Error(checkError.message);
  const result = check as { status: string; user_id?: string; must_change?: boolean; left?: number; minutes?: number };

  if (result.status === 'locked') {
    throw new Fail(429, `Too many wrong tries for this number. Try again in ${result.minutes ?? 15} minutes.`, { locked: true });
  }
  if (result.status === 'wrong') {
    const left = result.left ?? 0;
    throw new Fail(
      401,
      `That password does not match this phone number. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
      { wrong: true, left },
    );
  }

  if (result.status === 'expired') {
    throw new Fail(401, 'That temporary password has expired. Ask the shop for a new one.', { expired: true });
  }

  if (result.status === 'ok' && result.user_id) {
    const profile = await profileOf(result.user_id);
    if (!profile.email) throw new Error('The account has no sign-in address');
    if (result.must_change) {
      // the shop gave a temporary password: nobody gets in until the customer has chosen their own
      const next = checkNewPassword(body, password);
      if (!next.ok) throw new Fail(400, next.error);
      if (next.value === null) return reply(200, { ok: true, must_change: true, name: profile.name || name });
      const { error: pinError } = await service.rpc('axon_walkin_set_pin', { p_phone: phone, p_pin: next.value });
      if (pinError) throw new Error(pinError.message);
    }
    return reply(200, { ok: true, token_hash: await keyFor(profile.email), is_new: false, name: profile.name || name, customer_code: profile.code });
  }

  // a number we have not seen: make the account
  if (!(await allowed(ip, 'new'))) throw new Fail(429, 'Too many new accounts from this connection. Please try again later.');
  const email = walkinEmail(MAILBOX, phone);
  let userId: string | null = null;
  const created = await service.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { axon_role: 'customer', axon_walkin: 'true', full_name: name, phone },
  });
  if (created.data?.user) {
    userId = created.data.user.id;
  } else {
    // an earlier try may have made the account and stopped before saving the password: pick it up
    const { data: found } = await service.from('axon_profiles').select('id').eq('email', email).maybeSingle();
    if (!found) throw new Error(created.error?.message ?? 'The account could not be made');
    userId = found.id as string;
  }
  const { error: regError } = await service.rpc('axon_walkin_register', { p_phone: phone, p_pin: password, p_user: userId });
  if (regError) {
    if (/duplicate key|already exists/i.test(regError.message)) {
      throw new Fail(409, 'This phone number was just registered. Please try again.');
    }
    throw new Error(regError.message);
  }
  const profile = await profileOf(userId);
  return reply(200, { ok: true, token_hash: await keyFor(email), is_new: true, name: profile.name || name, customer_code: profile.code });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Use POST.' });
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.action === 'enter') return await enter(req, body);
    return reply(400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { ok: false, error: e.message, ...e.extra });
    console.error('axon-walkin', e instanceof Error ? e.message : e);
    return reply(500, { ok: false, error: 'Something went wrong on the server. Please try again.' });
  }
});
