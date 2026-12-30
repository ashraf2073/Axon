// AXON email and file helper for the verified tick. Runs on Supabase Edge Functions (Deno).
//
//   action "submitted"  the owner (signed in) asks for the "we got your request" email
//   action "decided"    the admin (passcode) asks for the approved or declined email; the photos are then deleted
//   action "files"      the admin (passcode) asks for short-lived links to a waiting request's photos
//   action "moderation" the admin (passcode) asks for the email about an action against an account:
//                       event "imposed" or "lifted" with the action's id, or "denied" with the review request's id
//   action "receipt"    the buyer or the shop (signed in) asks for the receipt of a paid order to be emailed
//   action "due"        no input: sends the account, report and receipt emails that are owed, and erases
//                       in-shop visitors who left without logging out
//
// Deploy it with the "Deploy functions" workflow (GitHub > Actions). It needs these GitHub secrets:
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
import qrcode from 'npm:qrcode-generator@2.0.4';
import { buildEmail, buildModerationEmail, buildReportAnswer, type MailKind, type ModerationKind } from './emails.ts';
import { buildReceiptMail, type MailReceipt } from './receiptMail.ts';
import { dueEmails, DUE_WINDOW_MS, type DueRow } from './due.ts';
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
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-axon-device',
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
  // the caller's address (for the lock-out) and the admin phone's key go on to the database
  const headers: Record<string, string> = {};
  for (const name of ['x-forwarded-for', 'x-axon-device']) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const anon = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers },
  });
  const { data, error } = await anon.rpc('axon_admin', { p_code: code, p_action: 'login', p_args: {} });
  if (error) throw new Error(error.message);
  const res = data as { ok?: boolean; error?: string } | null;
  if (res?.ok) return;
  if (res?.error === 'locked') throw new Fail(429, 'Too many wrong tries. Wait a few minutes.');
  if (res?.error === 'other_phone') throw new Fail(403, 'The admin passcode is locked to another phone.');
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

/**
 * The one place an email leaves from. `showReason` is for the admin, who has to be told why Gmail said no;
 * an owner only needs to know to try again. The full reason is always written to the function's logs.
 */
async function deliver(to: string, toName: string, mail: { subject: string; html: string; text: string }, showReason: boolean): Promise<void> {
  if (!GMAIL_ADDRESS || !GMAIL_APP_PASSWORD) {
    throw new Fail(503, 'Email is not switched on yet (GMAIL_ADDRESS or GMAIL_APP_PASSWORD is missing).');
  }
  try {
    await smtpSend(
      connectTls,
      { host: SMTP_HOST, port: SMTP_PORT, user: GMAIL_ADDRESS, pass: GMAIL_APP_PASSWORD, fromName: SENDER_NAME },
      { to, toName, subject: mail.subject, html: mail.html, text: mail.text },
    );
  } catch (e) {
    console.error('smtp', e instanceof SmtpError ? `${e.code ?? ''} ${e.message}` : String(e));
    const reason = e instanceof SmtpError ? e.message : `Could not connect to the mail server. ${String(e).slice(0, 160)}`;
    throw new Fail(502, showReason ? `The email was not sent. ${reason}` : 'The email could not be sent just now. Please try again in a moment.');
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
    await deliver(to, ctx.ownerName, buildEmail(kind, ctx), kind !== 'submitted');
  } catch (e) {
    if (!force) await service.from('axon_verifications').update({ [field]: null }).eq('id', row.id);
    throw e;
  }
  if (force) await service.from('axon_verifications').update({ [field]: stamp }).eq('id', row.id);
  return true;
}

const UUID = /^[0-9a-f-]{36}$/i;

interface SanctionRow {
  id: string;
  user_id: string | null;
  kind: 'restrict' | 'suspend' | 'ban';
  reason: string;
  ends_at: string | null;
  lifted_at: string | null;
  lifted_note: string;
  evasion_of: string | null;
  emailed_at: string | null;
  emailed_lifted_at: string | null;
}
interface AppealRow {
  id: string;
  sanction_id: string;
  status: 'open' | 'granted' | 'denied';
  decided_at: string | null;
  decision_note: string;
  emailed_at: string | null;
}

async function personFor(userId: string | null): Promise<{ email: string; name: string } | null> {
  if (!userId) return null;
  const { data } = await service.from('axon_profiles').select('full_name, email, walkin').eq('id', userId).maybeSingle();
  // an account made at a shop counter has no real email address
  if (!data || data.walkin || !data.email) return null;
  return { email: data.email as string, name: (data.full_name as string) || '' };
}

/** Claims the "sent" mark so two taps send one email; gives it back when sending fails. */
async function sendClaimed(table: string, id: string, field: string, send: () => Promise<void>, force: boolean): Promise<boolean> {
  const stamp = new Date().toISOString();
  if (!force) {
    const { data, error } = await service.from(table).update({ [field]: stamp }).eq('id', id).is(field, null).select('id');
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return false; // already sent
  }
  try {
    await send();
  } catch (e) {
    if (!force) await service.from(table).update({ [field]: null }).eq('id', id);
    throw e;
  }
  if (force) await service.from(table).update({ [field]: stamp }).eq('id', id);
  return true;
}

/** The email about an action against an account, a lifted action, or a refused review request. */
async function moderationMail(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const event = body.event;
  const force = body.force === true;
  const SANCTION =
    'id, user_id, kind, reason, ends_at, lifted_at, lifted_note, evasion_of, emailed_at, emailed_lifted_at';

  if (event === 'denied') {
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new Fail(400, 'That request is not valid.');
    const { data: a } = await service
      .from('axon_appeals')
      .select('id, sanction_id, status, decided_at, decision_note, emailed_at')
      .eq('id', body.id)
      .maybeSingle();
    if (!a) throw new Fail(404, 'That review request was not found.');
    const appeal = a as AppealRow;
    if (appeal.status !== 'denied') throw new Fail(409, 'Decide the review request first.');
    const { data: s } = await service.from('axon_sanctions').select(SANCTION).eq('id', appeal.sanction_id).maybeSingle();
    const sanction = s as SanctionRow | null;
    const who = await personFor(sanction?.user_id ?? null);
    if (!sanction || !who) return { ok: true, sent: false, reason: 'no_email' };
    const again = appeal.decided_at ? new Date(new Date(appeal.decided_at).getTime() + 7 * 86400000).toISOString() : null;
    const sent = await sendClaimed(
      'axon_appeals',
      appeal.id,
      'emailed_at',
      () =>
        sendModeration(who, 'review_denied', {
          name: who.name,
          action: sanction.kind,
          reason: sanction.reason,
          note: appeal.decision_note,
          nextAppealAt: again,
          logoUrl: LOGO_URL,
        }),
      force,
    );
    return { ok: true, sent };
  }

  if (event === 'report') {
    if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new Fail(400, 'That request is not valid.');
    return { ok: true, sent: await reportAnswer(body.id, force) };
  }

  if (event !== 'imposed' && event !== 'lifted') throw new Fail(400, 'Unknown request.');
  if (typeof body.id !== 'string' || !UUID.test(body.id)) throw new Fail(400, 'That request is not valid.');
  const { data: s } = await service.from('axon_sanctions').select(SANCTION).eq('id', body.id).maybeSingle();
  if (!s) throw new Fail(404, 'That action was not found.');
  const sanction = s as SanctionRow;
  const who = await personFor(sanction.user_id);
  // automatic bans (a new account that matched an old one) are not emailed: the address was only just typed in
  if (!who || sanction.evasion_of) return { ok: true, sent: false, reason: 'no_email' };

  if (event === 'imposed') {
    if (sanction.lifted_at) return { ok: true, sent: false, reason: 'already_lifted' };
    const sent = await sendClaimed(
      'axon_sanctions',
      sanction.id,
      'emailed_at',
      () =>
        sendModeration(who, sanction.kind, {
          name: who.name,
          action: sanction.kind,
          reason: sanction.reason,
          endsAt: sanction.ends_at,
          logoUrl: LOGO_URL,
        }),
      force,
    );
    return { ok: true, sent };
  }

  if (!sanction.lifted_at) throw new Fail(409, 'That action is still in force.');
  // an action that a stronger one took over is not "lifted" from the person's side
  if (/^Replaced by/i.test(sanction.lifted_note)) return { ok: true, sent: false, reason: 'replaced' };
  const granted = /^Review granted/i.test(sanction.lifted_note);
  const note = sanction.lifted_note.replace(/^Review granted:?\s*/i, '').replace(/^Lifted by the AXON team$/i, '');
  const sent = await sendClaimed(
    'axon_sanctions',
    sanction.id,
    'emailed_lifted_at',
    () => sendModeration(who, 'lifted', { name: who.name, action: sanction.kind, reason: sanction.reason, note, granted, logoUrl: LOGO_URL }),
    force,
  );
  return { ok: true, sent };
}

/** Tells the person who reported a chat what was decided. */
async function reportAnswer(id: string, force: boolean): Promise<boolean> {
  const { data } = await service.from('axon_chat_reports').select('id, reporter_id, outcome, reply').eq('id', id).maybeSingle();
  const r = data as { id: string; reporter_id: string | null; outcome: 'restrict' | 'suspend' | 'ban' | 'drop' | null; reply: string } | null;
  if (!r?.outcome) return false;
  const who = await personFor(r.reporter_id);
  if (!who) return false;
  const mail = buildReportAnswer({ name: who.name, outcome: r.outcome, reply: r.reply, logoUrl: LOGO_URL });
  return sendClaimed('axon_chat_reports', r.id, 'emailed_at', () => deliver(who.email, who.name, mail, true), force);
}

/** Emails the receipt of a paid order, once. The database decides who it goes to. */
async function receiptMail(orderId: string): Promise<{ sent: boolean; reason?: string }> {
  const { data, error } = await service.rpc('axon_receipt_mail_claim', { p_order: orderId });
  if (error) throw new Error(error.message);
  const claim = data as { state: string; email?: string; name?: string; receipt?: MailReceipt };
  if (claim.state !== 'send' || !claim.email || !claim.receipt) return { sent: claim.state === 'sent', reason: claim.state };
  let went = false;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(`AXONR:${claim.receipt.code}`);
    qr.make();
    const n = qr.getModuleCount();
    const matrix = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)));
    await deliver(claim.email, claim.name ?? '', buildReceiptMail(claim.receipt, matrix), false);
    went = true;
  } finally {
    await service.rpc('axon_receipt_mail_done', { p_order: orderId, p_sent: went });
  }
  return { sent: true };
}

/** Receipts that did not go out at the time, and in-shop visitors who never logged out. */
async function dueExtras(): Promise<{ receipts: number; reports: number; erased: number }> {
  let receipts = 0;
  let reports = 0;
  const { data: due } = await service.rpc('axon_receipt_mail_due', { p_limit: 20 });
  for (const id of (due ?? []) as string[]) {
    try {
      if ((await receiptMail(id)).sent) receipts += 1;
    } catch (e) {
      console.error('due receipt', id, String(e));
    }
  }
  const since = new Date(Date.now() - DUE_WINDOW_MS).toISOString();
  const { data: owed } = await service
    .from('axon_chat_reports')
    .select('id')
    .not('outcome', 'is', null)
    .is('emailed_at', null)
    .gt('decided_at', since)
    .limit(10);
  for (const r of (owed ?? []) as { id: string }[]) {
    try {
      if (await reportAnswer(r.id, false)) reports += 1;
    } catch (e) {
      console.error('due report', r.id, String(e));
    }
  }
  // after the receipts, so a visitor's receipt goes out before their details are removed
  const { data: erased, error } = await service.rpc('axon_visit_sweep');
  if (error) console.error('visit sweep', error.message);
  return { receipts, reports, erased: Number(erased ?? 0) };
}

function sendModeration(
  who: { email: string; name: string },
  kind: ModerationKind,
  ctx: Parameters<typeof buildModerationEmail>[1],
): Promise<void> {
  return deliver(who.email, who.name, buildModerationEmail(kind, ctx), true);
}

/**
 * Sends the account emails nobody has sent yet: an action that ran out on its own date, a ban made
 * automatically at sign-up, or one whose email failed when the admin acted. The "Send account emails"
 * workflow calls this every hour. It takes no input and each email is claimed first, so calling it
 * again sends nothing twice.
 */
async function dueMail(): Promise<Record<string, unknown>> {
  const now = Date.now();
  const since = new Date(now - DUE_WINDOW_MS).toISOString();
  const { data, error } = await service
    .from('axon_sanctions')
    .select('id, user_id, kind, reason, created_at, ends_at, lifted_at, lifted_note, evasion_of, emailed_at, emailed_lifted_at')
    // everything still running, and everything that stopped within the window
    .or(`and(lifted_at.is.null,ends_at.is.null),and(lifted_at.is.null,ends_at.gt."${since}"),lifted_at.gt."${since}"`)
    .limit(500);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as (DueRow & SanctionRow)[];
  let sent = 0;
  let failed = 0;
  for (const due of dueEmails(rows, now)) {
    if (sent + failed >= 20) break;
    const s = rows.find((r) => r.id === due.id)!;
    const who = await personFor(s.user_id);
    if (!who) continue;
    // an automatic ban is made at sign-up: wait until the person has shown the address is theirs
    if (s.evasion_of && !(await service.auth.admin.getUserById(s.user_id!)).data.user?.email_confirmed_at) continue;
    const lifted = due.event === 'lifted';
    try {
      const went = await sendClaimed(
        'axon_sanctions',
        s.id,
        lifted ? 'emailed_lifted_at' : 'emailed_at',
        () =>
          sendModeration(who, lifted ? 'lifted' : s.kind, {
            name: who.name,
            action: s.kind,
            reason: s.reason,
            endsAt: s.ends_at,
            note: due.ran_out
              ? 'The time set for this action is over.'
              : s.lifted_note.replace(/^Review granted:?\s*/i, '').replace(/^Lifted by the AXON team$/i, ''),
            granted: /^Review granted/i.test(s.lifted_note),
            logoUrl: LOGO_URL,
          }),
        false,
      );
      if (went) sent += 1;
    } catch (e) {
      failed += 1;
      console.error('due email', s.id, String(e));
    }
  }
  return { ok: true, sent, failed };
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

  if (action === 'due') {
    const extras = await dueExtras();
    return reply(200, { ...(await dueMail()), ...extras });
  }

  if (action === 'receipt') {
    const uid = await requireOwner(req);
    const id = body.order_id;
    if (typeof id !== 'string' || !UUID.test(id)) throw new Fail(400, 'That order is not valid.');
    const { data: order } = await service.from('axon_orders').select('customer_id, store_id').eq('id', id).maybeSingle();
    if (!order) throw new Fail(404, 'That order was not found.');
    if (order.customer_id !== uid) {
      const { data: store } = await service.from('axon_stores').select('owner_id').eq('id', order.store_id).maybeSingle();
      if (store?.owner_id !== uid) throw new Fail(403, 'That order is not yours.');
    }
    return reply(200, { ok: true, ...(await receiptMail(id)) });
  }

  if (action === 'moderation') {
    await requireAdmin(req, body.code);
    return reply(200, await moderationMail(body));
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
