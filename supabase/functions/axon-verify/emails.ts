// The three emails of the verified tick: "we got it", "approved" and "not this time".
// Plain TypeScript with no imports, so the app's test run can check the words and the layout.
// The function in index.ts is the only thing that sends them.

export type MailKind = 'submitted' | 'approved' | 'rejected';

export interface MailContext {
  ownerName: string;
  storeName: string;
  /** When the request was sent (ISO). */
  submittedAt: string;
  /** The first day a new request is allowed (ISO): 30 days after the request. */
  nextTryAt: string;
  /** The team's note to the owner, if they wrote one. */
  note?: string;
  logoUrl?: string;
  appName?: string;
}

export interface Mail {
  subject: string;
  html: string;
  text: string;
}

const C = {
  bg: '#06060f',
  card: '#11111c',
  border: '#1e1e2e',
  blue: '#3390ff',
  pink: '#ff1f6e',
  text: '#f0f0fa',
  off: '#9898b8',
  muted: '#6b6b88',
  green: '#00cc88',
  amber: '#ffab00',
  white: '#ffffff',
};
const FONT = "'Inter','Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";

export const DEFAULT_LOGO = 'https://axon-erp-5va3.onrender.com/icon.png';
export const CONTACT_EMAIL = 'servicestribridge@gmail.com';

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "05 Jan 2027", always in UTC so the email and the database agree on the day. */
export function mailDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function firstName(full: string): string {
  const f = (full || '').trim().split(/\s+/)[0];
  return f || 'there';
}

interface Layout {
  preheader: string;
  kicker: string;
  accent: string;
  headline: string;
  paragraphs: string[];
  box?: { title: string; lines: string[]; accent: string };
  ps: string;
  logoUrl: string;
  appName: string;
}

function layout(l: Layout): string {
  const paras = l.paragraphs
    .map((p) => `<p style="margin:0 0 14px 0;font-size:17px;line-height:1.55;color:${C.text};">${p}</p>`)
    .join('');
  const box = l.box
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:6px 0 18px 0;"><tr><td style="border:1px solid ${l.box.accent};border-radius:12px;padding:14px 16px;background:${C.bg};">` +
      `<div style="font-size:14px;letter-spacing:1px;text-transform:uppercase;color:${l.box.accent};margin-bottom:6px;">${l.box.title}</div>` +
      l.box.lines.map((x) => `<div style="font-size:16px;line-height:1.5;color:${C.off};">${x}</div>`).join('') +
      `</td></tr></table>`
    : '';
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(l.headline)}</title></head>` +
    `<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT};">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(l.preheader)}</div>` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.bg};"><tr><td align="center" style="padding:24px 12px;">` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:${C.card};border:1px solid ${C.border};border-radius:18px;">` +
    `<tr><td style="padding:26px 26px 0 26px;">` +
    `<img src="${escapeHtml(l.logoUrl)}" width="44" height="44" alt="${escapeHtml(l.appName)}" style="display:inline-block;vertical-align:middle;border-radius:10px;border:0;">` +
    `<span style="display:inline-block;vertical-align:middle;margin-left:10px;font-size:22px;letter-spacing:3px;color:${C.white};">${escapeHtml(l.appName.toUpperCase())}</span>` +
    `</td></tr>` +
    `<tr><td style="padding:22px 26px 0 26px;">` +
    `<div style="font-size:14px;letter-spacing:1.5px;text-transform:uppercase;color:${l.accent};margin-bottom:8px;">${escapeHtml(l.kicker)}</div>` +
    `<h1 style="margin:0 0 16px 0;font-size:28px;line-height:1.2;color:${C.white};font-weight:normal;">${escapeHtml(l.headline)}</h1>` +
    `${paras}${box}` +
    `</td></tr>` +
    `<tr><td style="padding:4px 26px 26px 26px;">` +
    `<p style="margin:0 0 14px 0;padding:10px 12px;border:1px solid ${C.border};border-radius:10px;font-size:14px;line-height:1.5;color:${C.off};"><strong style="color:${C.white};">Check your spam folder.</strong> If this email landed in Spam or Junk, open it and tap <strong style="color:${C.white};">Not spam</strong> (or Report not spam), so our next emails reach your inbox.</p>` +
    `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.5;color:${C.muted};font-style:italic;">${l.ps}</p>` +
    `<div style="border-top:1px solid ${C.border};padding-top:14px;font-size:14px;line-height:1.5;color:${C.muted};">` +
    `Questions? Write to <a href="mailto:${CONTACT_EMAIL}" style="color:${C.blue};">${CONTACT_EMAIL}</a>. ` +
    `Sent by the Axon group at Tribridge Studios.</div>` +
    `</td></tr></table></td></tr></table></body></html>`
  );
}

export const SPAM_NOTE =
  'Check your spam folder. If this email landed in Spam or Junk, open it and tap Not spam (or Report not spam), so our next emails reach your inbox.';

function toText(parts: string[]): string {
  return parts.filter(Boolean).join('\n\n') + `\n\n${SPAM_NOTE}\n\nQuestions? Write to ${CONTACT_EMAIL}.\nSent by the Axon group at Tribridge Studios.\n`;
}

export function buildEmail(kind: MailKind, ctx: MailContext): Mail {
  const store = escapeHtml(ctx.storeName);
  const name = escapeHtml(firstName(ctx.ownerName));
  const logoUrl = ctx.logoUrl || DEFAULT_LOGO;
  const appName = ctx.appName || 'AXON';
  const sent = mailDate(ctx.submittedAt);
  const next = mailDate(ctx.nextTryAt);
  const note = (ctx.note || '').trim();
  const plainName = firstName(ctx.ownerName);

  if (kind === 'submitted') {
    const subject = 'Your AXON verified tick request is in';
    const headline = 'Got it. Your request is with the Axon group.';
    const paragraphs = [
      `Hello ${name}, thank you for asking for the free verified tick for ${store}. Your photos and your document reached us safely, and they are now under consideration.`,
      `Someone on the Axon group will look at everything with a cup of tea and a very serious face. We will answer by email within 30 days.`,
    ];
    const lines = [
      `Sent on ${sent}.`,
      `No email from us by ${next}? Then the request was declined, and you can send a new one from ${next}.`,
      `A new request before that date is turned away, so please save your photos for later.`,
    ];
    const ps = 'The tick costs nothing and never will. If anyone asks you to pay for it, that was not us.';
    return {
      subject,
      html: layout({
        preheader: 'Photos and document received. We reply within 30 days.',
        kicker: 'Verification',
        accent: C.blue,
        headline,
        paragraphs,
        box: { title: 'What happens next', lines: lines.map(escapeHtml), accent: C.blue },
        ps,
        logoUrl,
        appName,
      }),
      text: toText([
        `Hello ${plainName},`,
        `Thank you for asking for the free verified tick for ${ctx.storeName}. Your photos and your document reached us safely and are now under consideration by the Axon group.`,
        `We will answer by email within 30 days.`,
        lines.join('\n'),
        ps,
      ]),
    };
  }

  if (kind === 'approved') {
    const subject = 'Your business is verified on AXON';
    const headline = `${ctx.storeName} is verified. The tick is yours.`;
    const paragraphs = [
      `Good news, ${name}. The Axon group looked at your photos and your document and ${store} now carries the verified tick.`,
      `You do not need to do anything. The tick shows next to your business name on its own, in search results, near me lists and on your storefront. Open the app and pull down on your list if it has not appeared yet.`,
      `Customers like to know the shop they find is a real one. Now they can tell.`,
    ];
    const extra = note ? [`A note from the team: ${escapeHtml(note)}`] : [];
    const ps = 'Wear it proudly. It looks good on you.';
    return {
      subject,
      html: layout({
        preheader: 'The verified tick is now on your business.',
        kicker: 'Verification approved',
        accent: C.green,
        headline,
        paragraphs: [...paragraphs, ...extra],
        ps,
        logoUrl,
        appName,
      }),
      text: toText([
        `Good news, ${plainName}.`,
        `The Axon group looked at your photos and your document and ${ctx.storeName} now carries the verified tick. It shows on its own. Nothing for you to do.`,
        note ? `A note from the team: ${note}` : '',
        ps,
      ]),
    };
  }

  const subject = 'About your AXON verified tick request';
  const headline = 'Not this time, but the door stays open.';
  const paragraphs = [
    `Hello ${name}, the Axon group looked at your request for ${store} and could not approve it this time. This is not a judgement on your business. It usually means a photo or a document was not clear enough for us to be sure.`,
  ];
  if (note) paragraphs.push(`What the team wrote: ${escapeHtml(note)}`);
  const lines = [
    `Clear daylight photos that show the signboard and the inside of the shop help a lot.`,
    `Photograph the document flat, with all four corners and every word readable.`,
    `You can send a new request from ${next}. Until then the app will turn a new request away.`,
  ];
  const ps = 'Still free, still fair, and we would be glad to say yes next time.';
  return {
    subject,
    html: layout({
      preheader: `You can ask again from ${next}.`,
      kicker: 'Verification',
      accent: C.amber,
      headline,
      paragraphs,
      box: { title: 'Before you try again', lines: lines.map(escapeHtml), accent: C.amber },
      ps,
      logoUrl,
      appName,
    }),
    text: toText([
      `Hello ${plainName},`,
      `The Axon group looked at your request for ${ctx.storeName} and could not approve it this time.`,
      note ? `What the team wrote: ${note}` : '',
      lines.join('\n'),
      ps,
    ]),
  };
}

// ---------------------------------------------------------------------------------------------
// Emails about actions against an account: the action itself, lifting it, and an answer to a request
// for a review. Plain and serious: nobody is cheerful about being banned.
// ---------------------------------------------------------------------------------------------

export type ModerationKind = 'restrict' | 'suspend' | 'ban' | 'lifted' | 'review_denied';

export interface ModerationContext {
  name: string;
  /** What was done: the action that was set, lifted or reviewed. */
  action: 'restrict' | 'suspend' | 'ban';
  /** The reason the team gave. */
  reason: string;
  /** When a suspension ends (ISO). */
  endsAt?: string | null;
  /** The team's note, when there is one. */
  note?: string;
  /** For "lifted": it was lifted because a review request was granted. */
  granted?: boolean;
  /** For "review_denied": the first day the person may ask again (ISO). */
  nextAppealAt?: string | null;
  logoUrl?: string;
  appName?: string;
}

const ACTION_WORD = { restrict: 'restricted', suspend: 'suspended', ban: 'banned' } as const;

export function buildModerationEmail(kind: ModerationKind, ctx: ModerationContext): Mail {
  const logoUrl = ctx.logoUrl || DEFAULT_LOGO;
  const appName = ctx.appName || 'AXON';
  const name = escapeHtml(firstName(ctx.name));
  const plainName = firstName(ctx.name);
  const word = ACTION_WORD[ctx.action];
  const reason = (ctx.reason || '').trim();
  const note = (ctx.note || '').trim();
  const ends = ctx.endsAt ? mailDate(ctx.endsAt) : '';
  const again = ctx.nextAppealAt ? mailDate(ctx.nextAppealAt) : '';

  if (kind === 'lifted') {
    const subject = ctx.granted ? 'Your AXON review was granted' : 'Your AXON account is open again';
    const headline = ctx.granted ? 'Your review was granted. Your account is open again.' : 'Your account is open again.';
    const paragraphs = [
      ctx.granted
        ? `Hello ${name}, the Axon group looked at your request again and lifted the action on your account. You can use AXON normally from now on.`
        : `Hello ${name}, the action on your AXON account has been lifted. You can use AXON normally from now on.`,
    ];
    if (note) paragraphs.push(`What the team wrote: ${escapeHtml(note)}`);
    const ps = 'Thank you for your patience. Please keep to the rules so we do not have to meet like this again.';
    return {
      subject,
      html: layout({
        preheader: 'The action on your account was lifted.',
        kicker: 'Account',
        accent: C.green,
        headline,
        paragraphs,
        ps,
        logoUrl,
        appName,
      }),
      text: toText([
        `Hello ${plainName},`,
        ctx.granted
          ? 'The Axon group looked at your request again and lifted the action on your account. You can use AXON normally from now on.'
          : 'The action on your AXON account has been lifted. You can use AXON normally from now on.',
        note ? `What the team wrote: ${note}` : '',
        ps,
      ]),
    };
  }

  if (kind === 'review_denied') {
    const subject = 'About your AXON request for a review';
    const headline = `We looked again. Your account stays ${word}.`;
    const paragraphs = [`Hello ${name}, the Axon group read your request for a review and the action on your account stays as it is.`];
    if (note) paragraphs.push(`What the team wrote: ${escapeHtml(note)}`);
    const lines = [
      `The reason on record: ${escapeHtml(reason)}`,
      again ? `You can ask again from ${again}. Open the app and use the notice on your account.` : 'You can ask again after 7 days, from the notice in the app.',
    ];
    const ps = 'If you have new facts, put them in the next request. That is what we look at.';
    return {
      subject,
      html: layout({
        preheader: 'The action on your account stays.',
        kicker: 'Review answered',
        accent: C.amber,
        headline,
        paragraphs,
        box: { title: 'What now', lines, accent: C.amber },
        ps,
        logoUrl,
        appName,
      }),
      text: toText([
        `Hello ${plainName},`,
        `The Axon group read your request for a review and the action on your account stays as it is (${word}).`,
        note ? `What the team wrote: ${note}` : '',
        `The reason on record: ${reason}`,
        again ? `You can ask again from ${again}.` : 'You can ask again after 7 days, from the notice in the app.',
        ps,
      ]),
    };
  }

  // the action itself
  const what =
    kind === 'restrict'
      ? 'You cannot use AXON with this account for now. When you open the app you can only see this notice, download your data and ask for a review. If you run a business, it is hidden from customers until the restriction is lifted.'
      : kind === 'suspend'
        ? `Your account is closed${ends ? ` until ${ends}` : ' for a while'}, then it opens again by itself. If you run a business, it is hidden from customers until then.`
        : 'Your account is closed until the Axon group lifts the ban. If you run a business, it is hidden from customers.';
  const subject = `Your AXON account is ${word}`;
  const headline = `Your account is ${word}.`;
  const paragraphs = [`Hello ${name}, the Axon group has ${word} your AXON account.`, escapeHtml(what)];
  const lines = [`${escapeHtml(reason)}`];
  const next = [
    'If you think this is a mistake, open the app and use the notice on your account to ask for a review. The team answers there and by email.',
  ];
  if (kind !== 'restrict') {
    next.push('For 30 days from today, a new account made with the same email address or phone number is banned too.');
  }
  const ps = 'We would rather have you here following the rules than not at all.';
  return {
    subject,
    html: layout({
      preheader: `Your AXON account is ${word}.`,
      kicker: 'Account notice',
      accent: kind === 'ban' ? C.pink : C.amber,
      headline,
      paragraphs,
      box: { title: 'The reason', lines, accent: kind === 'ban' ? C.pink : C.amber },
      ps: `${escapeHtml(next.join(' '))} ${escapeHtml(ps)}`,
      logoUrl,
      appName,
    }),
    text: toText([
      `Hello ${plainName},`,
      `The Axon group has ${word} your AXON account.`,
      what,
      `The reason: ${reason}`,
      ...next,
      ps,
    ]),
  };
}

/** The answer to someone who reported a chat. */
export function buildReportAnswer(ctx: { name: string; outcome: 'restrict' | 'suspend' | 'ban' | 'drop'; reply: string; logoUrl?: string; appName?: string }): Mail {
  const appName = ctx.appName || 'AXON';
  const plain = firstName(ctx.name);
  const dropped = ctx.outcome === 'drop';
  const headline = dropped ? 'We looked into your report.' : 'We looked into your report and acted on it.';
  const reply = ctx.reply.trim();
  return {
    subject: 'Your AXON report has been answered',
    html: layout({
      preheader: headline,
      kicker: 'Report',
      headline,
      accent: dropped ? C.blue : C.green,
      paragraphs: [`Hello ${escapeHtml(plain)}, thank you for telling us. Here is the answer from the Axon group:`, escapeHtml(reply)],
      ps: 'You can report a chat again if something else happens.',
      logoUrl: ctx.logoUrl || DEFAULT_LOGO,
      appName,
    }),
    text: toText([`Hello ${plain},`, headline, reply]),
  };
}
