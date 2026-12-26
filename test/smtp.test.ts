import * as net from 'node:net';
import { buildMime, checkAddress, type Conn, sendMail, SmtpError } from '../supabase/functions/axon-verify/smtp';

/** A pretend mail server on a local port, plus the same-shaped connection the real function uses. */
function fakeServer(opts: { password?: string; refuseRcpt?: boolean; silent?: boolean } = {}) {
  const mails: { from: string; to: string; body: string }[] = [];
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    if (opts.silent) return;
    let buf = '';
    let data = false;
    let cur = { from: '', to: '' };
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      for (;;) {
        if (data) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          mails.push({ ...cur, body: buf.slice(0, end) });
          buf = buf.slice(end + 5);
          data = false;
          sock.write('250 queued\r\n');
          continue;
        }
        const at = buf.indexOf('\r\n');
        if (at < 0) return;
        const line = buf.slice(0, at);
        buf = buf.slice(at + 2);
        commands.push(line.startsWith('AUTH') ? 'AUTH ...' : line);
        if (line.startsWith('EHLO')) sock.write('250-fake\r\n250-SIZE 100\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH PLAIN')) {
          const [, user, pass] = Buffer.from(line.slice(11), 'base64').toString().split('\0');
          sock.write(user === 'shop@gmail.test' && pass === (opts.password ?? 'secret') ? '235 ok\r\n' : '535 5.7.8 Username and Password not accepted\r\n');
        } else if (line.startsWith('MAIL FROM:')) {
          cur.from = line.slice(10);
          sock.write('250 ok\r\n');
        } else if (line.startsWith('RCPT TO:')) {
          cur.to = line.slice(8);
          sock.write(opts.refuseRcpt ? '550 no such user\r\n' : '250 ok\r\n');
        } else if (line === 'DATA') {
          data = true;
          sock.write('354 go\r\n');
        } else if (line === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('500 what\r\n');
      }
    });
    sock.on('error', () => undefined);
  });
  const connect = (_host: string, port: number): Promise<Conn> =>
    new Promise((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1');
      const waiting: ((t: string | null) => void)[] = [];
      const queue: (string | null)[] = [];
      const push = (t: string | null) => (waiting.length ? waiting.shift()!(t) : queue.push(t));
      sock.on('data', (d) => push(d.toString('utf8')));
      sock.on('close', () => push(null));
      sock.on('error', reject);
      sock.on('connect', () =>
        resolve({
          read: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise((r) => waiting.push(r))),
          write: (t) => new Promise<void>((r) => sock.write(t, () => r())),
          close: async () => void sock.destroy(),
        }),
      );
    });
  return new Promise<{ port: number; mails: typeof mails; commands: string[]; connect: typeof connect; close: () => void }>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: (server.address() as net.AddressInfo).port, mails, commands, connect, close: () => {
        sockets.forEach((x) => x.destroy());
        server.close();
      },
    }),
    ),
  );
}

const cfg = (port: number, pass = 'secret') => ({ host: 'x', port, user: 'shop@gmail.test', pass, fromName: 'AXON' });
const msg = { to: 'amina@owner.test', toName: 'Amina', subject: 'Hello', html: '<p>Hi</p>', text: 'Hi' };
const decode = (mime: string, type: string) =>
  Buffer.from(mime.split(`Content-Type: ${type}`)[1].split('\r\n\r\n')[1].split('\r\n--')[0].replace(/\r\n/g, ''), 'base64').toString('utf8');

describe('the mail sender', () => {
  test('talks the full conversation and delivers one message', async () => {
    const s = await fakeServer();
    await sendMail(s.connect, cfg(s.port), msg);
    s.close();
    expect(s.commands).toEqual(['EHLO axon.local', 'AUTH ...', 'MAIL FROM:<shop@gmail.test>', 'RCPT TO:<amina@owner.test>', 'DATA', 'QUIT']);
    expect(s.mails).toHaveLength(1);
    expect(s.mails[0].body).toMatch(/^From: "AXON" <shop@gmail.test>\r\n/);
    expect(decode(s.mails[0].body, 'text/html')).toBe('<p>Hi</p>');
  });

  test('a wrong app password gives a plain-words error that never contains the password', async () => {
    const s = await fakeServer();
    const err = await sendMail(s.connect, cfg(s.port, 'wrong-secret-xyz'), msg).catch((e) => e);
    s.close();
    expect(err).toBeInstanceOf(SmtpError);
    expect(err.code).toBe(535);
    expect(err.message).toMatch(/App Password/);
    expect(err.message).not.toContain('wrong-secret-xyz');
  });

  test('a refused recipient is reported', async () => {
    const s = await fakeServer({ refuseRcpt: true });
    await expect(sendMail(s.connect, cfg(s.port), msg)).rejects.toMatchObject({ code: 550 });
    s.close();
  });

  test('a server that never answers is given up on', async () => {
    const s = await fakeServer({ silent: true });
    await expect(sendMail(s.connect, cfg(s.port), msg, 300)).rejects.toThrow(/did not answer in time/);
    s.close();
  });

  test('lines that start with a dot are doubled so they cannot end the message early', async () => {
    const s = await fakeServer();
    const html = ['<p>a</p>', '.', '.hidden', '<p>b</p>'].join('\r\n');
    await sendMail(s.connect, cfg(s.port), { ...msg, html });
    s.close();
    expect(s.mails).toHaveLength(1);
    // the content is base64, so no raw line can start with a dot at all
    expect(s.mails[0].body).not.toMatch(/\r\n\.[^.]/);
  });
});

describe('the email text', () => {
  const now = new Date('2027-01-05T09:00:00Z');
  test('headers are tidy, dated, and a name with accents is written the way email expects', () => {
    const m = buildMime({ user: 'shop@gmail.test', fromName: 'Mama Njeri\'s' }, { ...msg, toName: 'Zoë', subject: 'Verified: Café' }, now);
    expect(m).toContain('Date: Tue, 05 Jan 2027 09:00:00 +0000');
    expect(m).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
    expect(m).toMatch(/To: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <amina@owner.test>/);
    expect(m).toMatch(/Message-ID: <[0-9a-f]{24}@gmail.test>/);
    expect(m.split('\r\n').every((l) => l.length <= 998)).toBe(true);
  });

  test('a subject or name cannot smuggle in extra headers', () => {
    const m = buildMime({ user: 'shop@gmail.test', fromName: 'AXON\r\nBcc: spy@x.test' }, { ...msg, subject: 'Hi\r\nBcc: spy@x.test' }, now);
    expect(m).not.toMatch(/\r\nBcc:/);
  });

  test('addresses are checked', () => {
    expect(checkAddress(' a@b.co ')).toBe('a@b.co');
    for (const bad of ['', 'nope', 'a@b', 'a b@c.com', 'a@b.com>\r\nRCPT TO:<x@y.com', '<a@b.com>']) {
      expect(() => checkAddress(bad)).toThrow(SmtpError);
    }
  });
});
