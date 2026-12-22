// Run by rerun.test.ts in its own process (the database engine cannot run inside the test runner).
// The database file is pasted again after every update, and an existing project runs only the newest
// parts. Both must work and must not damage anything already there.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const parts = readdirSync(path.join(root, 'supabase/parts'))
  .filter((f) => f.endsWith('.sql'))
  .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(read('test/contract/stubs.sql'));
await db.exec(read('supabase/schema.sql'));
await db.exec(`insert into auth.users (id, email, raw_user_meta_data)
  values ('00000000-0000-4000-8000-000000000001', 'o@x.test', '{"axon_role":"owner","full_name":"O"}')`);
await db.exec(`insert into axon_stores (id, owner_id, name, kind, lat, lng, verified, verified_at)
  values ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001', 'Kept Shop', 'shop', -1.2, 36.8, true, now())`);

await db.exec(read('supabase/schema.sql'));
for (const f of parts.slice(-3)) await db.exec(read(`supabase/parts/${f}`));

const { rows } = await db.query('select verified, lat from axon_stores');
if (rows.length !== 1 || rows[0].verified !== true || rows[0].lat !== -1.2) throw new Error(`data changed: ${JSON.stringify(rows)}`);

let refused = false;
try {
  await db.exec('update axon_stores set lng = null');
} catch (e) {
  refused = /axon_stores_geo_check/.test(String(e));
}
if (!refused) throw new Error('a one-sided pin was accepted after the re-run');
console.log('RERUN_OK');
await db.close();
process.exit(0);
