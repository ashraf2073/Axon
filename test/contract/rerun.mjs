// Run by rerun.test.ts in its own process (the database engine cannot run inside the test runner).
// The database file is pasted again after every update, and an existing project runs only the newest
// parts. Both must work and must not damage anything already there.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import bcrypt from 'bcryptjs';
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

// a new database has no admin passcode at all, and nothing opens the admin door
const fresh = await db.query('select code_hash from axon_admin');
if (fresh.rows.length !== 1 || fresh.rows[0].code_hash !== null) throw new Error('a fresh database should have an empty admin passcode');
const closed = await db.query(`select public.axon_admin('anything', 'login') as r`);
if (closed.rows[0].r.ok !== false || closed.rows[0].r.error !== 'bad_code') throw new Error('the admin door should be shut until a passcode is set');
// the hash made by the "Set admin passcode" workflow (bcryptjs) is understood by the database
const secret = 'rerun-test-passcode';
const hash = bcrypt.hashSync(secret, 10);
await db.query('update public.axon_admin set code_hash = $1 where id', [hash]);
const opened = await db.query(`select public.axon_admin($1, 'login') as r`, [secret]);
if (opened.rows[0].r.ok !== true) throw new Error('the database did not accept a bcryptjs hash');
const refused = await db.query(`select public.axon_admin('not-the-passcode', 'login') as r`);
if (refused.rows[0].r.ok !== false) throw new Error('a wrong passcode was accepted');
await db.exec(`insert into auth.users (id, email, raw_user_meta_data)
  values ('00000000-0000-4000-8000-000000000001', 'o@x.test', '{"axon_role":"owner","full_name":"O"}')`);
await db.exec(`insert into axon_stores (id, owner_id, name, kind, lat, lng, verified, verified_at)
  values ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001', 'Kept Shop', 'shop', -1.2, 36.8, true, now())`);

await db.exec(read('supabase/schema.sql'));
for (const f of parts.slice(-3)) await db.exec(read(`supabase/parts/${f}`));

const kept = await db.query('select code_hash from axon_admin');
if (kept.rows[0].code_hash !== hash) throw new Error('running the schema again changed the admin passcode');
const { rows } = await db.query('select verified, lat from axon_stores');
if (rows.length !== 1 || rows[0].verified !== true || rows[0].lat !== -1.2) throw new Error(`data changed: ${JSON.stringify(rows)}`);

let pinRefused = false;
try {
  await db.exec('update axon_stores set lng = null');
} catch (e) {
  pinRefused = /axon_stores_geo_check/.test(String(e));
}
if (!pinRefused) throw new Error('a one-sided pin was accepted after the re-run');

// A project that already has everything before version 3 runs only the update files. Its customers,
// shops and orders must come through untouched, and the customers must get their IDs.
const old = new PGlite({ extensions: { pgcrypto } });
await old.exec(read('test/contract/stubs.sql'));
const whole = read('supabase/schema.sql');
const upDir = path.join(root, 'supabase/upgrade');
const ups = readdirSync(upDir)
  .filter((f) => f.endsWith('.sql'))
  .sort((a, b) => Number(a.split('-')[2]) - Number(b.split('-')[2]));
const tailAt = whole.lastIndexOf('-- ====', whole.indexOf('-- Version 3:'));
await old.exec(whole.slice(0, tailAt));
await old.exec(`insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000001', 'o@x.test', '{"axon_role":"owner","full_name":"O"}'),
  ('00000000-0000-4000-8000-000000000002', 'c@x.test', '{"axon_role":"customer","full_name":"Old Customer"}'),
  ('00000000-0000-4000-8000-000000000003', 'd@x.test', '{"axon_role":"customer","full_name":"Other Customer"}')`);
await old.exec(`insert into axon_stores (id, owner_id, name, kind) values
  ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001', 'Old Shop', 'shop')`);
await old.exec(`insert into axon_orders (code, store_id, customer_id, customer_name, customer_phone, pay_method, total, currency)
  values ('ORD-OLD', '00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000002', 'Old Customer', '0711000111', 'cash', 50, 'KES')`);
const had = await old.query("select 1 from information_schema.columns where table_name = 'axon_profiles' and column_name = 'customer_code'");
if (had.rows.length !== 0) throw new Error('the old schema should not have customer IDs yet');
for (const f of ups) await old.exec(read(`supabase/upgrade/${f}`));
for (const f of ups) await old.exec(read(`supabase/upgrade/${f}`)); // pasting it twice is harmless

const custs = (await old.query("select customer_code, walkin from axon_profiles where role = 'customer'")).rows;
if (custs.length !== 2 || custs.some((c) => !/^C-[A-Z0-9]{6}$/.test(c.customer_code) || c.walkin !== false) || custs[0].customer_code === custs[1].customer_code) {
  throw new Error(`customers did not get their own IDs: ${JSON.stringify(custs)}`);
}
const owners = (await old.query("select customer_code from axon_profiles where role = 'owner'")).rows;
if (owners.length !== 1 || owners[0].customer_code !== null) throw new Error('an owner got a customer ID');
const shop = (await old.query('select delivery_mode, delivery_fee from axon_stores')).rows[0];
if (shop.delivery_mode !== 'none' || Number(shop.delivery_fee) !== 0) throw new Error('an old shop should start with no delivery');
const ord = (await old.query("select fulfilment, in_shop, total from axon_orders where code = 'ORD-OLD'")).rows[0];
if (ord.fulfilment !== 'pickup' || ord.in_shop !== false || Number(ord.total) !== 50) throw new Error(`an old order changed: ${JSON.stringify(ord)}`);
const fns = (await old.query("select pg_get_function_identity_arguments(oid) as a from pg_proc where proname = 'axon_place_order'")).rows;
if (fns.length !== 1 || !/p_address/.test(fns[0].a)) throw new Error(`checkout should have one version, the new one: ${JSON.stringify(fns)}`);
await old.close();

console.log('RERUN_OK');
await db.close();
process.exit(0);
