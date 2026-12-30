// AXON chat notifications. Runs on Supabase Edge Functions (Deno).
//
// After someone sends a chat message, the app calls this function with the message's id. It checks who
// is asking (their normal sign-in), asks the database who should be told (only the other person in the
// chat, once per message), and sends a high-priority Firebase Cloud Messaging notification to that
// person's phones.
//
// It needs one secret, FIREBASE_SERVICE_ACCOUNT: the private key file from Firebase (Project settings,
// Service accounts, Generate new private key), pasted whole. Without it the chat still works and the
// phones simply are not nudged. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are filled in by Supabase;
// the service key never leaves this function. Deploy with the "Deploy functions" workflow.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildOrderMessage, type OrderPushTarget } from './order.ts';
import { buildMessage, isDeadToken, parseServiceAccount, signAssertion, type PushTarget } from './push.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ACCOUNT = parseServiceAccount(Deno.env.get('FIREBASE_SERVICE_ACCOUNT'));
const TOKEN_URL = Deno.env.get('GOOGLE_TOKEN_URL') ?? 'https://oauth2.googleapis.com/token';
const FCM_BASE = Deno.env.get('FCM_BASE') ?? 'https://fcm.googleapis.com';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

let cached: { token: string; until: number } | null = null;

async function accessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.until > now + 60) return cached.token;
  const assertion = await signAssertion(ACCOUNT!, TOKEN_URL, now);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google refused the key: ${j.error_description ?? res.status}`);
  cached = { token: j.access_token, until: now + (j.expires_in ?? 3600) };
  return j.access_token;
}

async function sendOne(payload: Record<string, unknown>): Promise<'sent' | 'dead' | 'failed'> {
  const url = `${FCM_BASE}/v1/projects/${ACCOUNT!.project_id}/messages:send`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.ok) return 'sent';
  const text = await res.text().catch(() => '');
  if (isDeadToken(res.status, text)) return 'dead';
  if (res.status === 401) cached = null;
  console.error('axon-push FCM', res.status, text.slice(0, 200));
  return 'failed';
}

async function callerId(req: Request): Promise<string | null> {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return null;
  const { data, error } = await service.auth.getUser(jwt);
  return error ? null : (data?.user?.id ?? null);
}

async function fanOut(tokens: string[], build: (token: string) => Record<string, unknown>): Promise<Response> {
  if (!tokens?.length) return reply(200, { ok: true, sent: 0 });
  if (!ACCOUNT) return reply(200, { ok: true, sent: 0, configured: false });
  let sent = 0;
  let failed = 0;
  const dead: string[] = [];
  for (const token of tokens.slice(0, 5)) {
    const r = await sendOne(build(token));
    if (r === 'sent') sent += 1;
    else if (r === 'dead') dead.push(token);
    else failed += 1;
  }
  if (dead.length) await service.rpc('axon_push_forget', { p_tokens: dead });
  return reply(200, { ok: true, sent, failed, forgotten: dead.length });
}

async function message(req: Request, body: Record<string, unknown>): Promise<Response> {
  const caller = await callerId(req);
  if (!caller) return reply(401, { ok: false, error: 'Sign in first.' });
  const id = typeof body.message_id === 'string' ? body.message_id : '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply(400, { ok: false, error: 'Unknown message.' });
  const { data, error } = await service.rpc('axon_push_targets', { p_message: id, p_caller: caller });
  if (error) throw new Error(error.message);
  const target = data as (PushTarget & { tokens: string[] }) | null;
  if (!target) return reply(200, { ok: true, sent: 0 });
  return await fanOut(target.tokens, (token) => buildMessage(token, target));
}

/** A new order, a step forward, or a return: the other side is told once. */
async function order(req: Request, body: Record<string, unknown>): Promise<Response> {
  const caller = await callerId(req);
  if (!caller) return reply(401, { ok: false, error: 'Sign in first.' });
  const id = typeof body.order_id === 'string' ? body.order_id : '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply(400, { ok: false, error: 'Unknown order.' });
  const { data, error } = await service.rpc('axon_order_push_targets', { p_order: id, p_caller: caller });
  if (error) throw new Error(error.message);
  const target = data as (OrderPushTarget & { tokens: string[] }) | null;
  if (!target) return reply(200, { ok: true, sent: 0 });
  return await fanOut(target.tokens, (token) => buildOrderMessage(token, target));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Use POST.' });
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.action === 'message') return await message(req, body);
    if (body.action === 'order') return await order(req, body);
    return reply(400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    console.error('axon-push', e instanceof Error ? e.message : e);
    return reply(500, { ok: false, error: 'Something went wrong on the server. Please try again.' });
  }
});
