// A small SMTP sender (implicit TLS, like Gmail on port 465) with no imports and no Deno-only calls.
// The connection is handed in, so the same code runs inside Supabase and inside the app's tests.
//
// Supabase Edge Functions are not allowed to open connections to ports 25 and 587, so use 465.

export interface Conn {
  /** The next piece of text from the server, or null when the server hung up. */
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  close(): Promise<void>;
}
export type Connect = (host: string, port: number) => Promise<Conn>;

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  /** shown to the reader as the sender's name; the address is always `user` */
  fromName: string;
}

export interface Message {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
}

export class SmtpError extends Error {
  constructor(
    message: string,
    /** the server's reply code, when there was one */
    readonly code?: number,
  ) {
    super(message);
  }
}

const enc = new TextEncoder();

function toBase64(s: string): string {
  const bytes = enc.encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** base64 cut into lines of 76 characters, as email requires */
function wrap64(s: string): string {
  return (toBase64(s).match(/.{1,76}/g) ?? ['']).join('\r\n');
}

/** A header value with no line breaks, and non-ASCII letters written the way email expects. */
function header(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${toBase64(clean)}?=`;
}

function quoted(name: string): string {
  const clean = name.replace(/[\r\n"\\]+/g, ' ').trim();
  return /^[\x20-\x7e]*$/.test(clean) ? `"${clean}"` : header(clean);
}

const ADDRESS = /^[^\s<>"',;:\\()[\]]+@[^\s<>"',;:\\()[\]]+\.[^\s<>"',;:\\()[\]]+$/;

export function checkAddress(a: string): string {
  const t = (a ?? '').trim();
  if (!ADDRESS.test(t) || t.length > 254) throw new SmtpError(`"${t.slice(0, 60)}" is not a valid email address.`);
  return t;
}

function randomId(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The whole email as text, ready to send after the DATA command. */
export function buildMime(cfg: Pick<SmtpConfig, 'user' | 'fromName'>, m: Message, now = new Date()): string {
  const from = checkAddress(cfg.user);
  const to = checkAddress(m.to);
  const boundary = `axon-${randomId()}`;
  const domain = from.split('@')[1];
  const lines = [
    `From: ${quoted(cfg.fromName || 'AXON')} <${from}>`,
    `To: ${m.toName ? `${quoted(m.toName)} ` : ''}<${to}>`,
    `Subject: ${header(m.subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomId()}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap64(m.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap64(m.html),
    `--${boundary}--`,
    '',
  ];
  return lines.join('\r\n');
}

/** Reads one full reply (a reply may span several lines: "250-..." then "250 ..."). */
class Reader {
  private buf = '';
  constructor(private conn: Conn) {}

  private async line(): Promise<string> {
    for (;;) {
      const at = this.buf.indexOf('\r\n');
      if (at >= 0) {
        const l = this.buf.slice(0, at);
        this.buf = this.buf.slice(at + 2);
        return l;
      }
      const more = await this.conn.read();
      if (more === null) throw new SmtpError('The mail server closed the connection.');
      this.buf += more;
    }
  }

  async reply(): Promise<{ code: number; text: string }> {
    const parts: string[] = [];
    for (;;) {
      const l = await this.line();
      const m = /^(\d{3})([ -])(.*)$/.exec(l);
      if (!m) throw new SmtpError('The mail server sent something unexpected.');
      parts.push(m[3]);
      if (m[2] === ' ') return { code: Number(m[1]), text: parts.join(' ') };
    }
  }
}

function explain(code: number, text: string): string {
  if (code === 535 || code === 534) {
    return 'Gmail refused the login. Check GMAIL_ADDRESS and that GMAIL_APP_PASSWORD is a Google App Password (not the normal password).';
  }
  if (code === 550 || code === 553 || code === 554) return `The mail server refused the message (${code}). ${text.slice(0, 120)}`;
  return `The mail server answered ${code}. ${text.slice(0, 120)}`;
}

async function run(connect: Connect, cfg: SmtpConfig, message: Message): Promise<void> {
  const mime = buildMime(cfg, message);
  const from = checkAddress(cfg.user);
  const to = checkAddress(message.to);
  const conn = await connect(cfg.host, cfg.port);
  const rd = new Reader(conn);
  const expect = async (codes: number[]) => {
    const r = await rd.reply();
    if (!codes.includes(r.code)) throw new SmtpError(explain(r.code, r.text), r.code);
    return r;
  };
  const say = async (cmd: string, codes: number[]) => {
    await conn.write(`${cmd}\r\n`);
    return expect(codes);
  };
  try {
    await expect([220]);
    await say('EHLO axon.local', [250]);
    await say(`AUTH PLAIN ${toBase64(`\u0000${cfg.user}\u0000${cfg.pass}`)}`, [235]);
    await say(`MAIL FROM:<${from}>`, [250]);
    await say(`RCPT TO:<${to}>`, [250, 251]);
    await say('DATA', [354]);
    // a line that starts with a dot must be doubled, and the message ends with a lone dot
    const body = mime.replace(/\r\n\./g, '\r\n..');
    await conn.write(`${body.endsWith('\r\n') ? body : `${body}\r\n`}.\r\n`);
    await expect([250]);
    try {
      await conn.write('QUIT\r\n');
      // a polite goodbye; the message is already accepted, so a slow answer does not matter
      let t: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([rd.reply().catch(() => null), new Promise((r) => (t = setTimeout(r, 1000)))]);
      clearTimeout(t);
    } catch {
      // the message is already accepted
    }
  } finally {
    try {
      await conn.close();
    } catch {
      // already closed
    }
  }
}

/** Sends one email. Throws SmtpError with a plain-words message if anything goes wrong. */
export async function sendMail(connect: Connect, cfg: SmtpConfig, message: Message, timeoutMs = 25000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let opened: Conn | undefined;
  const track: Connect = async (host, port) => (opened = await connect(host, port));
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SmtpError('The mail server did not answer in time.')), timeoutMs);
  });
  try {
    await Promise.race([run(track, cfg, message), timeout]);
  } catch (e) {
    // give up the connection so nothing is left hanging after a timeout
    try {
      await opened?.close();
    } catch {
      // already closed
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
