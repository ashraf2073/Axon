// AXON shopping inside a shop. Runs on Supabase Edge Functions (Deno).
//
// A shopper standing in a shop gives a name and an email address, and nothing else. This function makes
// a temporary account for that one visit and answers with a one-time key that the app (or the web shop)
// turns into a signed-in session. The email is kept only to send the receipt. When the shopper logs out
// the account and email are erased (and after 12 hours in any case). The shop keeps its copy of a paid
// receipt, with the name and phone number on it.
//
// It needs the GMAIL_ADDRESS secret already used by the other emails: the private sign-in address of each
// visit is built from it (you+v1a2b3c@gmail.com) and never receives any mail. SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are filled in by Supabase; the service key never leaves this function.
// Deploy with the "Deploy functions" workflow (without Supabase's own login check, because the person is
// not signed in yet).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { checkVisit, visitAddress } from './walkin.ts';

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

async function allowed(ip: string): Promise<boolean> {
  const { data, error } = await service.rpc('axon_walkin_hit', { p_ip: ip, p_kind: 'visit' });
  if (error) throw new Error(error.message);
  return data === true;
}

async function visit(req: Request, body: Record<string, unknown>): Promise<Response> {
  if (!MAILBOX) throw new Fail(503, 'In-shop shopping is not set up yet. The GMAIL_ADDRESS secret is missing.');
  const checked = checkVisit(body);
  if (!checked.ok) throw new Fail(400, checked.error);
  const { name, phone, email } = checked.visit;
  if (!(await allowed(callerAddress(req)))) throw new Fail(429, 'Too many visits from this connection. Please wait a little and try again.');

  const address = visitAddress(MAILBOX, crypto.randomUUID());
  const created = await service.auth.admin.createUser({
    email: address,
    email_confirm: true,
    user_metadata: { axon_role: 'customer', axon_walkin: 'true', full_name: name, phone },
  });
  const userId = created.data?.user?.id;
  if (!userId) throw new Error(created.error?.message ?? 'The visit could not be started');
  const { error: openError } = await service.rpc('axon_visit_open', { p_user: userId, p_email: email });
  if (openError) {
    await service.auth.admin.deleteUser(userId);
    throw new Error(openError.message);
  }
  const { data, error } = await service.auth.admin.generateLink({ type: 'magiclink', email: address });
  const token = data?.properties?.hashed_token;
  if (error || !token) throw new Error(error?.message ?? 'No key was made');
  return reply(200, { ok: true, token_hash: token, name });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Use POST.' });
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.action === 'visit') return await visit(req, body);
    if (body.action === 'enter') return reply(410, { ok: false, error: 'Please update the AXON app to shop inside a shop.' });
    return reply(400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { ok: false, error: e.message, ...e.extra });
    console.error('axon-walkin', e instanceof Error ? e.message : e);
    return reply(500, { ok: false, error: 'Something went wrong on the server. Please try again.' });
  }
});
