// Builds the AXON email templates for Supabase Auth (Authentication > Emails).
//
//   node scripts/make-emails.mjs                      writes supabase/emails/*.html and emails.json
//   node scripts/make-emails.mjs --preview <folder>   also writes copies with sample values, to look at
//   node scripts/make-emails.mjs --check              changes nothing; fails if supabase/emails is out of date
//
// Every template is made from the same layout below, so the look changes in one place. The words
// {{ .Token }}, {{ .Email }} and the like are Supabase's own variables: they stay in the files and
// Supabase fills them in when it sends the email. Nothing else in the files is dynamic.
//
// The logo is the app icon already published with the download page. To use another picture set
// LOGO_URL (any public https address) before running this.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_LOGO_URL = 'https://axon-erp-5va3.onrender.com/icon.png';

const C = {
  bg: '#06060f',
  dk: '#0c0c18',
  card: '#11111c',
  border: '#1e1e2e',
  border2: '#28283c',
  blue: '#0057b8',
  blueLight: '#3390ff',
  pink: '#ff1f6e',
  pinkDark: '#b5004d',
  text: '#f0f0fa',
  off: '#9898b8',
  muted: '#6b6b88',
  green: '#00cc88',
  amber: '#ffab00',
  red: '#ff3a52',
  purple: '#7c5cf6',
  white: '#ffffff',
};

const HEAD = "'Inter','Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const BODY = "'Inter','Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',Menlo,Consolas,'Liberation Mono','Courier New',monospace";

const CONTACT = {
  email: 'servicestribridge@gmail.com',
  whatsapp: '+254 759 858 428',
  whatsappUrl: 'https://wa.me/254759858428',
  instagram: '@tribridge_studios',
  instagramUrl: 'https://www.instagram.com/tribridge_studios',
};

/** The variables Supabase can fill in, per template. A template may only use the ones listed for it. */
const COMMON = ['Email', 'SiteURL', 'Data'];

const NOT_YOU =
  `Was this not you? On the login screen tap <strong style="color:${C.white};">Forgot password</strong> and choose a new password, ` +
  `then tell us at <a href="mailto:${CONTACT.email}" style="color:${C.blueLight};text-decoration:underline;">${CONTACT.email}</a> ` +
  `or on WhatsApp ${CONTACT.whatsapp} so we can look into it.`;

const strong = (s) => `<strong style="color:${C.white};">${s}</strong>`;

/**
 * show: 'code' prints {{ .Token }} in a big box, 'button' prints a button for {{ .ConfirmationURL }},
 * 'none' is a notice only. note: the small box under it. field: Supabase's name for the template in
 * its API. notify: the API switch that turns a security notification on.
 */
export const TEMPLATES = [
  {
    key: 'confirm-signup',
    label: 'Confirm sign up',
    field: 'confirmation',
    vars: [...COMMON, 'Token', 'TokenHash'],
    subject: 'Your AXON code: time to make it official',
    preheader: 'A short code is all that stands between you and a very tidy business.',
    kicker: 'Confirm your email',
    accent: C.blueLight,
    headline: 'Welcome to AXON. Let us make it official.',
    body: [
      'Somebody, and we are hoping it was you, just used this address to create an AXON account. Type the code below into the app and your account springs to life.',
      'Running a business or just here to shop? Either way you are in good company. The notebook, the calculator and that one receipt nobody can find are about to be replaced by something that does the adding up for you.',
    ],
    show: 'code',
    codeLabel: 'Your confirmation code',
    note: {
      tone: 'info',
      text: 'The code works once and expires soon. If you did not sign up, ignore this email. The account stays unconfirmed and nobody gets in.',
    },
    ps: 'Codes are shy. They hate being shared, so keep this one between you and the app.',
  },
  {
    key: 'invite-user',
    label: 'Invite user',
    field: 'invite',
    vars: [...COMMON, 'ConfirmationURL', 'Token', 'TokenHash', 'RedirectTo'],
    subject: 'You have been invited to AXON',
    preheader: 'Somebody saved you a seat. Tap the button to take it.',
    kicker: 'You are invited',
    accent: C.purple,
    headline: 'Somebody saved you a seat at the AXON table.',
    body: [
      `You have been invited to join AXON, the business manager that turns shoeboxes of receipts into a clear picture of profit and loss. This invite was made for ${strong('{{ .Email }}')}.`,
      'Tap the button to accept it and set up your account. It takes less time than counting the till.',
    ],
    show: 'button',
    buttonLabel: 'Accept the invite',
    note: {
      tone: 'info',
      text: 'Were you not expecting this? No problem. Ignore the email and nothing happens.',
    },
    ps: 'No dress code. Bring a strong password and a good mood.',
  },
  {
    key: 'change-email',
    label: 'Change email address',
    field: 'email_change',
    vars: [...COMMON, 'NewEmail', 'Token', 'TokenHash', 'ConfirmationURL', 'RedirectTo'],
    subject: 'Confirm your new AXON email address',
    preheader: 'One code and the new address is official.',
    kicker: 'Email change',
    accent: C.amber,
    headline: 'Moving house? Let us update the address.',
    body: [
      `We got a request to change the email on your AXON account from ${strong('{{ .Email }}')} to ${strong('{{ .NewEmail }}')}. Enter the code below to approve it.`,
      'Your sales, stock and profit history move with you. Only the address on the envelope changes.',
    ],
    show: 'code',
    codeLabel: 'Your confirmation code',
    note: {
      tone: 'warn',
      text: 'If you did not ask for this, ignore this email and keep your current address. It is also a good moment to change your password.',
    },
    ps: 'Old email addresses never die. They just stop getting invoices.',
  },
  {
    key: 'reset-password',
    label: 'Reset password',
    field: 'recovery',
    vars: [...COMMON, 'Token', 'TokenHash', 'ConfirmationURL', 'RedirectTo'],
    subject: 'Reset your AXON password',
    preheader: 'Your password reset code is inside. It works once.',
    kicker: 'Password reset',
    accent: C.pink,
    headline: 'Oops. The password took a day off.',
    body: [
      'It happens to the best of us. Enter the code below in the AXON app, then choose a new password.',
      'For your safety you will be signed out on every device, so log in again with the new password.',
    ],
    show: 'code',
    codeLabel: 'Your reset code',
    note: {
      tone: 'info',
      text: 'The code works once and expires soon. Did not ask for this? Ignore this email. Your password has not changed and nobody can reset it without the code.',
    },
    ps: 'Tip: three random words beat a clever symbol. "maize-lantern-river" is stronger than "P@ssw0rd!" and easier to remember.',
  },
  {
    key: 'reauthentication',
    label: 'Reauthentication',
    field: 'reauthentication',
    vars: [...COMMON, 'Token', 'TokenHash'],
    subject: 'Your AXON security code',
    preheader: 'A quick ID check before a sensitive change.',
    kicker: 'Security check',
    accent: C.amber,
    headline: 'A quick ID check. No queue.',
    body: [
      'You are about to change something sensitive on your AXON account, such as your password. Enter the code below in the app to show it is really you.',
    ],
    show: 'code',
    codeLabel: 'Your security code',
    note: {
      tone: 'warn',
      text: 'Did not start this? Ignore this email and think about changing your password, just in case.',
    },
    ps: 'Think of us as the bouncer: polite, but firm.',
  },
  {
    key: 'password-changed',
    label: 'Password changed',
    field: 'password_changed_notification',
    notify: 'mailer_notifications_password_changed_enabled',
    vars: [...COMMON],
    subject: 'Your AXON password was changed',
    preheader: 'If this was you, nothing to do.',
    kicker: 'Security notice',
    accent: C.green,
    headline: 'Password changed. Hopefully by you.',
    body: [
      `The password for ${strong('{{ .Email }}')} was just changed. If that was you, there is nothing more to do. Go forth and balance books.`,
    ],
    show: 'none',
    note: { tone: 'warn', text: NOT_YOU },
    ps: 'Read the box above with the urgency of a shopkeeper who just heard the till drawer open.',
  },
  {
    key: 'email-changed',
    label: 'Email address changed',
    field: 'email_changed_notification',
    notify: 'mailer_notifications_email_changed_enabled',
    vars: [...COMMON, 'OldEmail'],
    subject: 'Your AXON email address was changed',
    preheader: 'The email on your account has moved.',
    kicker: 'Security notice',
    accent: C.amber,
    headline: 'Your email address just moved house.',
    body: [
      `The email on your AXON account was changed from ${strong('{{ .OldEmail }}')} to ${strong('{{ .Email }}')}. If you made the change, congratulations on the new place.`,
    ],
    show: 'none',
    note: { tone: 'warn', text: NOT_YOU },
    ps: 'We send this note so you always know who has the keys.',
  },
];

const hex = (h, a) => {
  const n = h.replace('#', '');
  return `rgba(${parseInt(n.slice(0, 2), 16)},${parseInt(n.slice(2, 4), 16)},${parseInt(n.slice(4, 6), 16)},${a})`;
};

function codeBlock(t) {
  return `
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 8px;">
              <tr>
                <td align="center" bgcolor="${C.dk}" style="background:${C.dk};border:1px solid ${C.border2};border-top:3px solid ${C.pink};border-radius:16px;padding:20px 10px 16px;">
                  <div style="font-family:${BODY};font-size:14px;line-height:18px;letter-spacing:3px;text-transform:uppercase;color:${C.off};">${t.codeLabel}</div>
                  <div class="code" style="font-family:${MONO};font-size:38px;line-height:48px;font-weight:bold;letter-spacing:10px;padding:8px 0 4px 10px;color:${C.white};">{{ .Token }}</div>
                  <div style="font-family:${BODY};font-size:14px;line-height:18px;color:${C.muted};">Press and hold the code to copy it</div>
                </td>
              </tr>
            </table>`;
}

function buttonBlock(t) {
  return `
            <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:28px auto 10px;">
              <tr>
                <td align="center" bgcolor="${C.pink}" style="background:${C.pink};background-image:linear-gradient(90deg,${C.pinkDark},${C.pink});border-radius:14px;">
                  <a href="{{ .ConfirmationURL }}" style="display:inline-block;padding:15px 36px;font-family:${HEAD};font-size:21px;line-height:26px;color:${C.white};text-decoration:none;border-radius:14px;">${t.buttonLabel}</a>
                </td>
              </tr>
            </table>
            <p style="margin:6px 0 0;font-family:${BODY};font-size:14px;line-height:20px;color:${C.muted};text-align:center;word-break:break-all;">
              Button not working? Copy this link into your browser:<br>
              <a href="{{ .ConfirmationURL }}" style="color:${C.blueLight};text-decoration:underline;">{{ .ConfirmationURL }}</a>
            </p>`;
}

function noteBlock(note) {
  const color = note.tone === 'warn' ? C.amber : C.blueLight;
  return `
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;">
              <tr>
                <td bgcolor="${C.card}" style="background:${hex(color, 0.1)};border-left:3px solid ${color};border-radius:10px;padding:14px 16px;font-family:${BODY};font-size:16px;line-height:23px;color:${C.off};">
                  ${note.text}
                </td>
              </tr>
            </table>`;
}

export function render(t, { logoUrl = DEFAULT_LOGO_URL } = {}) {
  const filler = '&nbsp;&zwnj;'.repeat(60);
  const paragraphs = t.body
    .map(
      (p) =>
        `            <p style="margin:0 0 14px;font-family:${BODY};font-size:18px;line-height:27px;color:${C.text};">${p}</p>`,
    )
    .join('\n');
  const cta = t.show === 'code' ? codeBlock(t) : t.show === 'button' ? buttonBlock(t) : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="color-scheme" content="dark light">
  <meta name="supported-color-schemes" content="dark light">
  <title>${t.subject}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&amp;display=swap" rel="stylesheet">
  <style>
    body { margin:0; padding:0; background:${C.bg}; -webkit-text-size-adjust:100%; }
    table { border-collapse:separate; border-spacing:0; }
    img { border:0; outline:none; text-decoration:none; }
    a { color:${C.blueLight}; }
    @media only screen and (max-width:600px) {
      .wrap { padding:14px 8px !important; }
      .card { padding:28px 20px !important; }
      .h1 { font-size:28px !important; line-height:34px !important; }
      .code { font-size:30px !important; letter-spacing:6px !important; padding-left:6px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:${C.bg};">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.bg};mso-hide:all;">${t.preheader}${filler}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg};">
    <tr>
      <td align="center" class="wrap" style="padding:28px 12px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">

          <!-- logo -->
          <tr>
            <td align="center" style="padding:6px 0 22px;">
              <img src="${logoUrl}" width="88" height="88" alt="AXON" style="display:block;margin:0 auto;width:88px;height:88px;border-radius:22px;border:1px solid ${C.border2};">
              <div style="padding:14px 0 0 14px;font-family:${HEAD};font-size:30px;line-height:34px;letter-spacing:14px;color:${C.white};">AXON</div>
              <div style="padding:2px 0 0 4px;font-family:${BODY};font-size:12px;line-height:16px;letter-spacing:4px;text-transform:uppercase;color:${C.off};">edge of operations</div>
            </td>
          </tr>

          <!-- card -->
          <tr>
            <td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-radius:22px;overflow:hidden;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr><td height="4" style="height:4px;line-height:4px;font-size:0;border-radius:22px 22px 0 0;background:${C.pink};background-image:linear-gradient(90deg,${C.blue},${C.pink});">&nbsp;</td></tr>
                <tr>
                  <td class="card" style="padding:34px 32px 30px;">
                    <span style="display:inline-block;padding:5px 14px;border-radius:999px;background:${hex(t.accent, 0.14)};border:1px solid ${hex(t.accent, 0.4)};font-family:${BODY};font-size:14px;line-height:18px;letter-spacing:2px;text-transform:uppercase;color:${t.accent};">${t.kicker}</span>
                    <h1 class="h1" style="margin:18px 0 16px;font-family:${HEAD};font-size:32px;line-height:38px;font-weight:normal;color:${C.white};">${t.headline}</h1>
${paragraphs}${cta}${noteBlock(t.note)}
                    <p style="margin:22px 0 0;padding:12px 14px;border:1px solid ${C.border2};border-radius:12px;font-family:${BODY};font-size:14px;line-height:21px;color:${C.off};">${strong('Check your spam folder.')} If this email landed in Spam or Junk, open it and tap ${strong('Not spam')} (or Report not spam), so our next emails reach your inbox.</p>
                    <p style="margin:18px 0 0;padding-top:18px;border-top:1px solid ${C.border};font-family:${BODY};font-size:16px;line-height:23px;color:${C.off};"><span style="color:${C.pink};">P.S.</span> ${t.ps}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- footer -->
          <tr>
            <td align="center" style="padding:24px 16px 6px;font-family:${BODY};font-size:15px;line-height:22px;color:${C.muted};">
              <div style="color:${C.off};">AXON, by Tribridge Studios</div>
              <div style="padding-top:4px;">
                <a href="mailto:${CONTACT.email}" style="color:${C.blueLight};text-decoration:none;">${CONTACT.email}</a>
                &nbsp;&middot;&nbsp;
                <a href="${CONTACT.whatsappUrl}" style="color:${C.blueLight};text-decoration:none;">WhatsApp ${CONTACT.whatsapp}</a>
                &nbsp;&middot;&nbsp;
                <a href="${CONTACT.instagramUrl}" style="color:${C.blueLight};text-decoration:none;">${CONTACT.instagram}</a>
              </div>
              <div style="padding-top:12px;font-size:13px;line-height:19px;">
                This is an automated message sent to {{ .Email }}. If you need a hand, write to us at the email above.
              </div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
}

const VARIABLE = /\{\{\s*([^}]*?)\s*\}\}/g;

/** Stops the build if a template uses a variable Supabase does not fill in for that email. */
function checkVariables(t, html) {
  for (const m of html.matchAll(VARIABLE)) {
    const v = /^\.(\w+)$/.exec(m[1]);
    if (!v) throw new Error(`${t.key}: "${m[0]}" is not a plain {{ .Variable }}`);
    if (!t.vars.includes(v[1])) throw new Error(`${t.key}: {{ .${v[1]} }} is not available in this email`);
  }
  if (t.show === 'code' && !html.includes('{{ .Token }}')) throw new Error(`${t.key}: the code is missing`);
  if (t.show === 'button' && !html.includes('{{ .ConfirmationURL }}')) throw new Error(`${t.key}: the link is missing`);
}

export function buildEmails({ logoUrl = process.env.LOGO_URL || DEFAULT_LOGO_URL } = {}) {
  if (!/^https:\/\//.test(logoUrl)) throw new Error(`LOGO_URL must be a public https address (got: ${logoUrl})`);
  return TEMPLATES.map((t) => {
    const html = render(t, { logoUrl });
    checkVariables(t, html);
    return { ...t, file: `${t.key}.html`, html };
  });
}

/** Sample values, only for looking at the result in a browser. */
const SAMPLE = {
  Token: '482917',
  TokenHash: 'abc123',
  Email: 'wanjiru@example.com',
  NewEmail: 'wanjiru.maina@example.com',
  OldEmail: 'wanjiru@example.com',
  ConfirmationURL: 'https://yourproject.supabase.co/auth/v1/verify?token=abc123&type=invite',
  SiteURL: 'https://axon-erp-5va3.onrender.com',
  RedirectTo: 'https://axon-erp-5va3.onrender.com',
  Data: '',
};

export const fillSample = (html) => html.replace(VARIABLE, (_, name) => SAMPLE[name.replace(/^\./, '')] ?? '');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const emails = buildEmails();
  const out = path.join(root, 'supabase', 'emails');
  const check = process.argv.includes('--check');
  if (!check) mkdirSync(out, { recursive: true });
  const stale = [];
  const put = (name, text) => {
    const file = path.join(out, name);
    if (check) {
      if (!existsSync(file) || readFileSync(file, 'utf8') !== text) stale.push(name);
    } else {
      writeFileSync(file, text);
    }
  };
  for (const e of emails) put(e.file, e.html);
  // templates that were dropped from the list must not linger in the folder
  if (existsSync(out)) {
    const keep = new Set(emails.map((e) => e.file));
    for (const f of readdirSync(out)) {
      if (!f.endsWith('.html') || keep.has(f)) continue;
      if (check) stale.push(f);
      else rmSync(path.join(out, f));
    }
  }
  const manifest = emails.map(({ key, label, file, field, notify, subject, vars }) => ({
    key,
    label,
    file,
    subjectField: `mailer_subjects_${field}`,
    contentField: `mailer_templates_${field}_content`,
    notifyField: notify ?? null,
    subject,
    variables: vars,
  }));
  put('emails.json', `${JSON.stringify(manifest, null, 2)}\n`);
  if (check) {
    if (stale.length) {
      console.error(`supabase/emails is out of date (${stale.join(', ')}). Run: node scripts/make-emails.mjs`);
      process.exit(1);
    }
    console.log('supabase/emails is up to date');
    process.exit(0);
  }
  console.log(`Wrote ${emails.length} templates to supabase/emails`);

  const i = process.argv.indexOf('--preview');
  if (i > -1 && process.argv[i + 1]) {
    const dir = path.resolve(process.argv[i + 1]);
    mkdirSync(dir, { recursive: true });
    for (const e of emails) writeFileSync(path.join(dir, e.file), fillSample(e.html));
    console.log(`Wrote previews to ${dir}`);
  }
}
