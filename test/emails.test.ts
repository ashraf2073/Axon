import { execFile, execFileSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import http from 'http';
import path from 'path';

/**
 * The branded emails in supabase/emails are made by scripts/make-emails.mjs and sent to Supabase by
 * scripts/push-emails.mjs. These tests run the same scripts the person and the workflow run.
 */
const root = path.join(__dirname, '..');
const dir = path.join(root, 'supabase', 'emails');
const cleanEnv = () => {
  const env = { ...process.env };
  delete env.LOGO_URL;
  return env;
};

interface Entry {
  key: string;
  file: string;
  subject: string;
  subjectField: string;
  contentField: string;
  notifyField: string | null;
  variables: string[];
}
const manifest: Entry[] = JSON.parse(readFileSync(path.join(dir, 'emails.json'), 'utf8'));
const html = (e: Entry) => readFileSync(path.join(dir, e.file), 'utf8');

test('every email Supabase can send has a template, and the files are not out of date', () => {
  expect(manifest.map((e) => e.key).sort()).toEqual(
    ['change-email', 'confirm-signup', 'email-changed', 'invite-user', 'password-changed', 'reauthentication', 'reset-password'].sort(),
  );
  for (const e of manifest) expect(existsSync(path.join(dir, e.file))).toBe(true);
  // fails if someone edited a file by hand instead of scripts/make-emails.mjs
  execFileSync('node', [path.join(root, 'scripts/make-emails.mjs'), '--check'], { env: cleanEnv(), encoding: 'utf8' });
});

test('every email is branded, safe to send and uses only variables Supabase fills in', () => {
  for (const e of manifest) {
    const text = html(e);
    // the logo comes first, as a public https picture, with the brand name as fallback text
    expect(text).toMatch(/<img src="https:\/\/[^"]+" width="88" height="88" alt="AXON"/);
    expect(text.indexOf('<img')).toBeLessThan(text.indexOf('<h1'));
    expect(text).toContain('edge of operations');
    // no emoji, no scripts, no forms, and small enough that Gmail does not cut it off
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(text).not.toMatch(/<script|<form|<iframe/i);
    expect(Buffer.byteLength(text)).toBeLessThan(100_000);
    // variables: plain {{ .Name }} only, and only the ones Supabase offers for this email
    const used = [...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const v of used) {
      expect(v).toMatch(/^\.\w+$/);
      expect(e.variables).toContain(v.slice(1));
    }
    expect(e.subject).not.toContain('{{');
  }
});

test('the emails the app depends on carry the code, and never ask for a link to be opened', () => {
  for (const key of ['confirm-signup', 'reset-password', 'reauthentication', 'change-email']) {
    const e = manifest.find((m) => m.key === key)!;
    const text = html(e);
    expect(text).toContain('{{ .Token }}');
    expect(text).not.toContain('{{ .ConfirmationURL }}');
  }
  // an invitation is the one email that is a link
  expect(html(manifest.find((m) => m.key === 'invite-user')!)).toContain('href="{{ .ConfirmationURL }}"');
});

test('the apply script sends every template, the subjects and the Gmail sender to Supabase', async () => {
  const seen: { method?: string; url?: string; auth?: string; body?: Record<string, unknown> }[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    const env = {
      ...cleanEnv(),
      SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co',
      SUPABASE_ACCESS_TOKEN: 'sbp_test_token',
      GMAIL_ADDRESS: 'axon.test@gmail.com',
      GMAIL_APP_PASSWORD: 'wxyz qrst uvab cdef',
      API_BASE: `http://127.0.0.1:${port}`,
    };
    const out = await new Promise<string>((resolve, reject) =>
      execFile('node', [path.join(root, 'scripts/push-emails.mjs')], { env, encoding: 'utf8' }, (err, stdout, stderr) =>
        err ? reject(new Error(`${stderr}${stdout}`)) : resolve(stdout),
      ),
    );
    expect(out).toContain('Done.');
    // secrets are never printed
    expect(out).not.toContain('wxyzqrstuvabcdef');
    expect(out).not.toContain('wxyz qrst');
    expect(out).not.toContain('sbp_test_token');

    expect(seen).toHaveLength(1);
    const call = seen[0];
    expect(call.method).toBe('PATCH');
    expect(call.url).toBe('/v1/projects/abcdefghijklmnop/config/auth');
    expect(call.auth).toBe('Bearer sbp_test_token');
    const body = call.body!;
    for (const e of manifest) {
      expect(body[e.subjectField]).toBe(e.subject);
      expect(body[e.contentField]).toBe(html(e));
    }
    expect(body.mailer_templates_confirmation_content).toContain('{{ .Token }}');
    expect(body.mailer_notifications_password_changed_enabled).toBe(true);
    expect(body.mailer_notifications_email_changed_enabled).toBe(true);
    expect(body).not.toHaveProperty('mailer_notifications_mfa_factor_enrolled_enabled');
    expect(body).not.toHaveProperty('mailer_templates_magic_link_content');
    expect(body).toMatchObject({
      mailer_otp_length: 6,
      smtp_host: 'smtp.gmail.com',
      smtp_port: '465',
      smtp_user: 'axon.test@gmail.com',
      // the spaces Google shows in an App Password are removed
      smtp_pass: 'wxyzqrstuvabcdef',
      smtp_admin_email: 'axon.test@gmail.com',
      smtp_sender_name: 'AXON',
    });
    expect(body).not.toHaveProperty('site_url');
  } finally {
    server.close();
  }
});

test('the apply script refuses half a Gmail setup and a wrong project address, and changes nothing in a dry run', () => {
  const run = (extra: Record<string, string>, ...args: string[]) =>
    execFileSync('node', [path.join(root, 'scripts/push-emails.mjs'), ...args], {
      env: { ...cleanEnv(), SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co', ...extra },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  expect(() => run({ GMAIL_APP_PASSWORD: 'wxyzqrstuvabcdef' }, '--dry')).toThrow(/both GMAIL_ADDRESS and GMAIL_APP_PASSWORD/);
  expect(() => run({ GMAIL_ADDRESS: 'not-an-email', GMAIL_APP_PASSWORD: 'wxyzqrstuvabcdef' }, '--dry')).toThrow(/must be an email address/);
  expect(() => run({ SUPABASE_URL: 'https://supabase.com/dashboard/project/x' }, '--dry')).toThrow(/Project URL/);
  const out = run({ GMAIL_ADDRESS: 'axon.test@gmail.com', GMAIL_APP_PASSWORD: 'wxyz qrst uvab cdef' }, '--dry');
  expect(out).toContain('Dry run');
  expect(out).not.toContain('wxyzqrstuvabcdef');
  expect(out).not.toContain('wxyz qrst');
});

test('every email tells people to check their spam folder and mark the email as not spam', () => {
  for (const e of manifest) {
    const text = html(e);
    expect(text).toContain('Check your spam folder.');
    expect(text).toMatch(/Not spam/);
    // the professional typeface, not the handwriting one
    expect(text).not.toMatch(/Patrick/);
    expect(text).toContain("'Inter'");
  }
});
