import { execFile } from 'node:child_process';
import * as http from 'node:http';
import * as path from 'node:path';

const root = path.join(__dirname, '..');
const script = path.join(root, 'scripts/set-admin-passcode.mjs');
const baseEnv = () => {
  const e: Record<string, string> = { ...(process.env as Record<string, string>) };
  for (const k of ['ADMIN_PASSCODE', 'SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_PROJECT_REF', 'API_BASE', 'BCRYPT_DIR']) delete e[k];
  return e;
};
const run = (env: Record<string, string>, args: string[] = []) =>
  new Promise<{ code: number; out: string }>((resolve) =>
    execFile('node', [script, ...args], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' }, (err, stdout, stderr) =>
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` }),
    ),
  );

describe('setting the admin passcode from a secret', () => {
  test('a passcode that is too short or has a space at the end is refused before anything is sent', async () => {
    const env = { ...baseEnv(), SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co', SUPABASE_ACCESS_TOKEN: 'sbp_x' };
    expect((await run({ ...env, ADMIN_PASSCODE: 'short' })).out).toMatch(/8 to 64 characters/);
    expect((await run({ ...env, ADMIN_PASSCODE: 'long-enough-code ' })).out).toMatch(/space/);
    expect((await run({ ...env })).out).toMatch(/is empty/);
  });

  test('only a bcrypt hash is sent, never the passcode, and the secrets stay out of the output', async () => {
    const seen: { url?: string; auth?: string; query?: string }[] = [];
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        seen.push({ url: req.url, auth: req.headers.authorization, query: JSON.parse(raw).query });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('[{"id":true}]');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const secret = 'My$ecret\'Passcode"2027';
      const r = await run({
        ...baseEnv(),
        SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co',
        SUPABASE_ACCESS_TOKEN: 'sbp_test_token',
        ADMIN_PASSCODE: secret,
        API_BASE: `http://127.0.0.1:${port}`,
      });
      expect(r.code).toBe(0);
      expect(r.out).toContain('Done.');
      expect(r.out).not.toContain(secret);
      expect(r.out).not.toContain('sbp_test_token');
      expect(seen).toHaveLength(2);
      expect(seen[0].url).toBe('/v1/projects/abcdefghijklmnop/database/query');
      expect(seen[0].auth).toBe('Bearer sbp_test_token');
      expect(seen[0].query).toMatch(/^update public\.axon_admin set code_hash = '\$2a\$10\$[./A-Za-z0-9]{53}' where id returning id$/);
      expect(seen[0].query).not.toContain('Passcode');
      // the admin phone lock is cleared, so a new or reinstalled phone can take over
      expect(seen[1].query).toBe('update public.axon_admin set device_hash = null, device_next = null where id');
    } finally {
      server.close();
    }
  });

  test('it says so when the database has no admin row yet, and --dry sends nothing', async () => {
    let hits = 0;
    const server = http.createServer((req, res) => {
      hits++;
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('[]');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const env = {
        ...baseEnv(),
        SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co',
        SUPABASE_ACCESS_TOKEN: 'sbp_test_token',
        ADMIN_PASSCODE: 'a-long-enough-code',
        API_BASE: `http://127.0.0.1:${port}`,
      };
      const dry = await run(env, ['--dry']);
      expect(dry.code).toBe(0);
      expect(hits).toBe(0);
      const real = await run(env);
      expect(real.code).not.toBe(0);
      expect(real.out).toMatch(/Run the AXON database parts/);
    } finally {
      server.close();
    }
  });
});
