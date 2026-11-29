// Applies the AXON email setup to your Supabase project, so nothing has to be pasted by hand.
//
//   node scripts/push-emails.mjs            applies it
//   node scripts/push-emails.mjs --dry      only lists what would be sent (secrets are never printed)
//
// It sets, through the Supabase Management API:
//   - the subject and the HTML of every email in supabase/emails (run scripts/make-emails.mjs first)
//   - the "Password changed" and "Email address changed" security notifications, switched on
//   - the code length of one-time codes, set to 6 to match the app
//   - Google (Gmail) as the SMTP sender, when GMAIL_ADDRESS and GMAIL_APP_PASSWORD are given
//   - the Site URL, when SITE_URL is given
//
// Needs, as environment variables:
//   SUPABASE_ACCESS_TOKEN   a personal access token from supabase.com/dashboard/account/tokens
//   SUPABASE_URL            the Project URL (the project reference is taken from it)
//                           or SUPABASE_PROJECT_REF instead
// Optional:
//   GMAIL_ADDRESS and GMAIL_APP_PASSWORD (a Google App Password, which needs 2-Step Verification on the
//   account; see myaccount.google.com/apppasswords), SMTP_SENDER_NAME
//   SITE_URL, API_BASE (only for tests)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Security notifications that are switched on. The others stay as they are in the dashboard. */
const NOTIFY_ON = ['mailer_notifications_password_changed_enabled', 'mailer_notifications_email_changed_enabled'];

export function projectRef(env) {
  const direct = (env.SUPABASE_PROJECT_REF || '').trim();
  if (direct) return direct;
  const raw = (env.SUPABASE_URL || '').trim().replace(/^["']+|["']+$/g, '');
  if (!raw) throw new Error('Set SUPABASE_URL (the Project URL) or SUPABASE_PROJECT_REF.');
  const host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  const ref = host.split('.')[0];
  if (!ref || ref === 'supabase' || ref === 'app' || ref === 'www') {
    throw new Error(`SUPABASE_URL must be the Project URL, like https://yourproject.supabase.co (got: ${raw})`);
  }
  return ref;
}

/** The body sent to Supabase. */
export function buildPayload(env = process.env, dir = path.join(root, 'supabase', 'emails')) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'emails.json'), 'utf8'));
  const body = { mailer_otp_length: 6 };
  for (const e of manifest) {
    body[e.subjectField] = e.subject;
    body[e.contentField] = readFileSync(path.join(dir, e.file), 'utf8');
    if (e.notifyField) body[e.notifyField] = NOTIFY_ON.includes(e.notifyField);
  }
  const user = (env.GMAIL_ADDRESS || '').trim();
  // Google shows an App Password as four groups of four letters with spaces; the spaces are not part of it
  const pass = (env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (user && pass) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) throw new Error(`GMAIL_ADDRESS must be an email address (got: ${user})`);
    body.smtp_host = 'smtp.gmail.com';
    body.smtp_port = '465';
    body.smtp_user = user;
    body.smtp_pass = pass;
    body.smtp_admin_email = user;
    body.smtp_sender_name = (env.SMTP_SENDER_NAME || 'AXON').trim();
  } else if (user || pass) {
    throw new Error('To set Gmail, give both GMAIL_ADDRESS and GMAIL_APP_PASSWORD.');
  }
  if ((env.SITE_URL || '').trim()) body.site_url = env.SITE_URL.trim();
  return body;
}

async function main() {
  const dry = process.argv.includes('--dry');
  const env = process.env;
  const ref = projectRef(env);
  const body = buildPayload(env);

  console.log(`Project: ${ref}`);
  for (const [k, v] of Object.entries(body)) {
    const shown = k === 'smtp_pass' ? '(hidden)' : typeof v === 'string' && v.length > 60 ? `${v.length} characters` : String(v);
    console.log(`  ${k}: ${shown}`);
  }
  if (dry) {
    console.log('Dry run: nothing was sent.');
    return;
  }

  const token = (env.SUPABASE_ACCESS_TOKEN || '').trim();
  if (!token) throw new Error('Set SUPABASE_ACCESS_TOKEN (a personal access token from supabase.com/dashboard/account/tokens).');
  const base = (env.API_BASE || 'https://api.supabase.com').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/projects/${ref}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 600);
    throw new Error(`Supabase answered ${res.status}. ${text}`);
  }
  console.log('Done. Supabase now sends the AXON emails.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`Could not apply the email setup: ${e.message}`);
    process.exit(1);
  });
}
