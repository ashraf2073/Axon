// Sets the AXON admin passcode from a secret, so it never has to be written in the code.
//
//   node scripts/set-admin-passcode.mjs         sets it
//   node scripts/set-admin-passcode.mjs --dry   checks the passcode and the project, sends nothing
//
// The passcode is turned into a bcrypt hash on this machine. Only the hash is sent to your database
// (through the Supabase Management API), so the passcode itself never appears in a query or a log.
//
// Needs, as environment variables:
//   ADMIN_PASSCODE          8 to 64 characters, no space at either end
//   SUPABASE_ACCESS_TOKEN   a personal access token from supabase.com/dashboard/account/tokens
//   SUPABASE_URL            the Project URL (or SUPABASE_PROJECT_REF)
// Optional: BCRYPT_DIR (a folder where `npm install bcryptjs@2.4.3` was run; the workflow uses it), API_BASE (tests).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRef } from './push-emails.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function checkPasscode(code) {
  if (typeof code !== 'string' || code === '') {
    throw new Error('ADMIN_PASSCODE is empty. Add it under Settings, Secrets and variables, Actions.');
  }
  if (code !== code.trim()) throw new Error('ADMIN_PASSCODE starts or ends with a space. Remove it and save the secret again.');
  if (code.length < 8 || code.length > 64) throw new Error('ADMIN_PASSCODE must be 8 to 64 characters long.');
  return code;
}

export function hashPasscode(code, env = process.env) {
  const require = createRequire(path.join(env.BCRYPT_DIR || root, 'noop.js'));
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync(code, 10);
  // pgcrypto in the database reads $2a$ hashes; bcryptjs 2 writes them. Anything else is refused.
  if (!/^\$2a\$10\$[./A-Za-z0-9]{53}$/.test(hash)) throw new Error('The hash came out in an unexpected shape.');
  return hash;
}

/** Only a checked hash goes into the SQL, so nothing typed by a person can ever be part of the statement. */
export function buildSql(hash) {
  if (!/^\$2a\$10\$[./A-Za-z0-9]{53}$/.test(hash)) throw new Error('Not a bcrypt hash.');
  return `update public.axon_admin set code_hash = '${hash}' where id returning id`;
}

export const FREE_PHONE_SQL = 'update public.axon_admin set device_hash = null, device_next = null where id';

async function main() {
  const dry = process.argv.includes('--dry');
  const env = process.env;
  const code = checkPasscode(env.ADMIN_PASSCODE);
  const ref = projectRef(env);
  const hash = hashPasscode(code, env);
  console.log(`Project: ${ref}`);
  console.log(`Passcode: ${code.length} characters (hidden)`);
  if (dry) {
    console.log('Dry run: nothing was sent.');
    return;
  }
  const token = (env.SUPABASE_ACCESS_TOKEN || '').trim();
  if (!token) throw new Error('Set SUPABASE_ACCESS_TOKEN (a personal access token from supabase.com/dashboard/account/tokens).');
  const base = (env.API_BASE || 'https://api.supabase.com').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: buildSql(hash) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase answered ${res.status}. ${text.split(hash).join('(hash)').slice(0, 400)}`);
  let rows;
  try {
    rows = JSON.parse(text);
  } catch {
    rows = null;
  }
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error('The admin table has no row to update. Run the AXON database parts (supabase/parts) first, then try again.');
  }
  // a new passcode also frees the admin from the phone it was locked to
  const free = await fetch(`${base}/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: FREE_PHONE_SQL }),
  });
  console.log('Done. The admin passcode is now the one in your ADMIN_PASSCODE secret.');
  console.log(free.ok ? 'The next phone to unlock the admin app becomes the admin phone.' : 'The admin phone lock could not be cleared (run the latest database update first).');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`Could not set the admin passcode: ${e.message}`);
    process.exit(1);
  });
}
