// AXON email and file helper for the verified tick. Runs on Supabase Edge Functions (Deno).
//
//   action "submitted"  the owner (signed in) asks for the "we got your request" email
//   action "decided"    the admin (passcode) asks for the approved or declined email; the photos are then deleted
//   action "files"      the admin (passcode) asks for short-lived links to a waiting request's photos
//
// Deploy it with the "Deploy verify function" workflow (GitHub > Actions). It needs these GitHub secrets:
//   GMAIL_ADDRESS       the Gmail address that sends the emails
//   GMAIL_APP_PASSWORD  a Google App Password for that address (not the normal password)
//   SMTP_SENDER_NAME    optional, the name people see, default "AXON"
// The emails go out through smtp.gmail.com on port 465. Supabase functions may not use ports 25 and 587.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are filled in by Supabase itself, and the
// service key never leaves this function.
//
// The function is deployed without Supabase's own login check because the admin has no account: it checks
// the owner's login or the admin passcode itself, below. An email that fails to send never undoes a request
// or a decision; the app shows a "send it again" button.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildEmail, type MailKind } from './emails.ts';
import { type Conn, sendMail as smtpSend, SmtpError } from './smtp.ts';

const BUCKET = 'axon-verification';
const SIGNED_SECONDS = 600;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const GMAIL_ADDRESS = (Deno.env.get('GMAIL_ADDRESS') ?? '').trim();
// Google shows the app password in groups with spaces; the spaces are not part of it
const GMAIL_APP_PASSWORD = (Deno.env.get('GMAIL_APP_PASSWORD') ?? '').replace(/\s+/g, '');
const SENDER_NAME = (Deno.env.get('SMTP_SENDER_NAME') ?? '').trim() || 'AXON';
const SMTP_HOST = Deno.env.get('SMTP_HOST') || 'smtp.gmail.com';
const SMTP_PORT = Number(Deno.env.get('SMTP_PORT') || 465);
const LOGO_URL = Deno.env.get('LOGO_URL') || undefined;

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
  ) {
    super(message);
  }
}

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

interface Row {
  id: string;
  store_id: string;
  owner_id: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  photo_paths: string[];
  doc_paths: string[];
  submitted_at: string;
  decided_at: string | null;
  decision_note: string;
  emailed_submitted_at: string | null;
  emailed_decided_at: string | null;
  files_removed_at: string | null;
}
const COLUMNS =
  'id, store_id, owner_id, status, photo_paths, doc_paths, submitted_at, decided_at, decision_note, emailed_submitted_at, emailed_decided_at, files_removed_at';

async function loadRow(id: unknown): Promise<Row> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Fail(400, 'That request is not valid.');
  const { data, error } = await service.from('axon_verifications').select(COLUMNS).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Fail(404, 'That request was not found.');
  return data as Row;
}

/** The signed-in owner, from the login the app sends. */
async function requireOwner(req: Request): Promise<string> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new Fail(401, 'Please sign in again.');
  const { data, error } = await service.auth.getUser(token);
  if (error || !data.user) throw new Fail(401, 'Please sign in again.');
  return data.user.id;
}

/** The admin passcode, checked by the same locked-out-after-guessing rule the admin panel uses. */
async function requireAdmin(req: Request, code: unknown): Promise<void> {
  if (typeof code !== 'string' || !code) throw new Fail(401, 'Enter the admin passcode.');
  const forwarded = req.headers.get('x-forwarded-for');
  const anon = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: forwarded ? { headers: { 'x-forwarded-for': forwarded } } : undefined,
  });
  const { data, error } = await anon.rpc('axon_admin', { p_code: code, p_action: 'login', p_args: {} });
  if (error) throw new Error(error.message);
  const res = data as { ok?: boolean; error?: string } | null;
  if (res?.ok) return;
  if (res?.error === 'locked') throw new Fail(429, 'Too many wrong tries. Wait a few minutes.');
  throw new Fail(401, 'That passcode is not right.');
}

async function removeFiles(row: Row): Promise<void> {
  if (row.files_removed_at) return;
  const paths = [...row.photo_paths, ...row.doc_paths];
  if (paths.length) {
    const { error } = await service.storage.from(BUCKET).remove(paths);
    if (error) throw new Error(error.message);
  }
  await service.from('axon_verifications').update({ files_removed_at: new Date().toISOString() }).eq('id', row.id);
}

/** Deletes the files of anything already decided or expired. Quiet housekeeping on every call. */
async function sweep(): Promise<void> {
  try {
    await service.rpc('axon_expire_verifications');
    const { data } = await service
      .from('axon_verifications')
      .select(COLUMNS)
      .neq('status', 'pending')
      .is('files_removed_at', null)
      .limit(20);
    for (const row of (data ?? []) as Row[]) {
      try {
        await removeFiles(row);
      } catch (e) {
        console.error('sweep', row.id, String(e));
      }
    }
  } catch (e) {
    console.error('sweep', String(e));
  }
}

async function contextFor(row: Row) {
  const [{ data: store }, { data: owner }] = await Promise.all([
    service.from('axon_stores').select('name').eq('id', row.store_id).maybeSingle(),
    service.from('axon_profiles').select('full_name, email').eq('id', row.owner_id).maybeSingle(),
  ]);
  if (!owner?.email) throw new Fail(422, 'This owner has no email address on file.');
  return {
    to: owner.email as string,
    ctx: {
      ownerName: (owner.full_name as string) || '',
      storeName: (store?.name as string) || 'your business',
      submittedAt: row.submitted_at,
      nextTryAt: new Date(new Date(row.submitted_at).getTime() + 30 * 86400000).toISOString(),
      note: row.decision_note,
      logoUrl: LOGO_URL,
    },
  };
}

/** An encrypted connection to the mail server, in the shape the small SMTP sender expects. */
async function connectTls(hostname: string, port: number): Promise<Conn> {
  const conn = await Deno.connectTls({ hostname, port });
  const reader = conn.readable.getReader();
  const writer = conn.writable.getWriter();
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  return {
    async read() {
      const { value, done } = await reader.read();
      return done ? null : dec.decode(value);
    },
    async write(text) {
      await writer.write(enc.encode(text));
    },
    async close() {
      try {
        await writer.close();
      } catch {
        // already closed
      }
      try {
        conn.close();
      } catch {
        // already closed
      }
    },
  };
}

async function sendMail(to: string, toName: string, kind: MailKind, ctx: Parameters<typeof buildEmail>[1]): Promise<void> {
  if (!GMAIL_ADDRESS || !GMAIL_APP_PASSWORD) {
    throw new Fail(503, 'Email is not switched on yet (GMAIL_ADDRESS or GMAIL_APP_PASSWORD is missing).');
  }
  const mail = buildEmail(kind, ctx);
  try {
    await smtpSend(
      connectTls,
      { host: SMTP_HOST, port: SMTP_PORT, user: GMAIL_ADDRESS, pass: GMAIL_APP_PASSWORD, fromName: SENDER_NAME },
      { to, toName, subject: mail.subject, html: mail.html, text: mail.text },
    );
  } catch (e) {
    console.error('smtp', e instanceof SmtpError ? `${e.code ?? ''} ${e.message}` : String(e));
    throw new Fail(502, 'The email could not be sent just now. Please try again in a moment.');
  }
}

/**
 * Sends one email at most once: the row is "claimed" first, so a double tap cannot send two. If the send
 * fails the claim is given back so a retry works. `force` skips the claim (admin pressed "send again").
 */
async function sendOnce(row: Row, kind: MailKind, field: 'emailed_submitted_at' | 'emailed_decided_at', force: boolean) {
  const { to, ctx } = await contextFor(row);
  const stamp = new Date().toISOString();
  if (!force) {
    const { data, error } = await service
      .from('axon_verifications')
      .update({ [field]: stamp })
      .eq('id', row.id)
      .is(field, null)
      .select('id');
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return false; // already sent
  }
  try {
    await sendMail(to, ctx.ownerName, kind, ctx);
  } catch (e) {
    if (!force) await service.from('axon_verifications').update({ [field]: null }).eq('id', row.id);
    throw e;
  }
  if (force) await service.from('axon_verifications').update({ [field]: stamp }).eq('id', row.id);
  return true;
}

async function handle(req: Request, body: Record<string, unknown>): Promise<Response> {
  const action = body.action;

  if (action === 'submitted') {
    const uid = await requireOwner(req);
    const row = await loadRow(body.id);
    if (row.owner_id !== uid) throw new Fail(403, 'That request is not yours.');
    await sweep();
    if (row.status !== 'pending') return reply(200, { ok: true, sent: false });
    const sent = await sendOnce(row, 'submitted', 'emailed_submitted_at', false);
    return reply(200, { ok: true, sent });
  }

  if (action === 'decided') {
    await requireAdmin(req, body.code);
    const row = await loadRow(body.id);
    if (row.status !== 'approved' && row.status !== 'rejected') {
      throw new Fail(409, row.status === 'expired' ? 'That request has expired.' : 'Decide the request first.');
    }
    try {
      await removeFiles(row);
    } catch (e) {
      console.error('remove files', row.id, String(e));
    }
    const sent = await sendOnce(row, row.status === 'approved' ? 'approved' : 'rejected', 'emailed_decided_at', body.force === true);
    await sweep();
    return reply(200, { ok: true, sent });
  }

  if (action === 'files') {
    await requireAdmin(req, body.code);
    const row = await loadRow(body.id);
    await sweep();
    if (row.status !== 'pending' || row.files_removed_at) return reply(200, { ok: true, photos: [], docs: [] });
    const sign = async (paths: string[]) => {
      const out: { path: string; url: string }[] = [];
      for (const path of paths) {
        const { data } = await service.storage.from(BUCKET).createSignedUrl(path, SIGNED_SECONDS);
        if (data?.signedUrl) out.push({ path, url: data.signedUrl });
      }
      return out;
    };
    return reply(200, { ok: true, photos: await sign(row.photo_paths), docs: await sign(row.doc_paths) });
  }

  throw new Fail(400, 'Unknown request.');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Use POST.' });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return reply(400, { ok: false, error: 'That request could not be read.' });
  }
  try {
    return await handle(req, body ?? {});
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { ok: false, error: e.message });
    console.error('axon-verify', String(e));
    return reply(500, { ok: false, error: 'Something went wrong on our side. Please try again.' });
  }
});
